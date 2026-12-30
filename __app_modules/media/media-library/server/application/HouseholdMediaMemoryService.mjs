/**
 * HouseholdMediaMemoryService — the household's shared memory of what has
 * played, across every screen.
 *
 *   recent      RQ-FIND-11  items played anywhere, newest first, labelled
 *                           with the screen they last played on
 *   carry on    RQ-FIND-12  unfinished items with every screen's open spot
 *               RQ-PLAY-09  (an item stays while ANY screen holds one), plus
 *                           the next episode of a series; anything playing on
 *                           a screen right now is returned as `nowOn` instead
 *   favourites  RQ-FIND-14  household items and collections
 *   history     job 6       the ledger's plays grouped into sittings, each named
 *                           (domain/playReading.mjs groupSittings, sittingLabel)
 *   removal     RQ-FIND-15  hide from recent / carry on / suggestions, undoable
 *   marks       RQ-FIND-13  watched / unwatched (MarkContentWatched)
 *   continue    lookup §13  Continue listening: long audio really heard (listened
 *                           time ≥ continue.minListenedMin), one row per book or
 *                           series, legacy entries reviewed (keep / clear). The
 *                           phone's Continue and carry on's long audio (the web's
 *                           Continue) are this one answer. Rules in
 *                           domain/continueListening.mjs.
 *
 * Pure list rules live in #domains/media/householdMediaList.mjs; this service
 * gathers progress records, the household lists, live screen state and item
 * display fields.
 *
 * Display fields come from the content catalog per item, cached for a few
 * minutes and bounded by a per-lookup timeout: a slow Plex must degrade an
 * entry to its bare id, never hang the start page.
 *
 * Carry on is built for every request from the progress records and the ledger as
 * they are now: a spot is never old. Only titles, pictures and what a season or a
 * book holds are remembered from earlier lookups.
 */
import { stampIso } from "../../../../../__capabilities/playback/server/public.mjs";
import {
  addFavourite,
  removeFavourite,
  favouritesIn,
  markRemoved,
  restoreRemoved,
  isHiddenByRemoval,
  buildHouseholdRecent,
  buildCarryOn,
  finishedEpisodeCandidates,
  playedOnOf,
  savedPlaces,
  hasCarryOnRow,
  earlierSpotsOf,
} from "../domain/householdMediaList.mjs";
import { readPlayReadingConfig } from "./playReadingConfig.mjs";
import { kindOfPlay, groupSittings, sittingLabel } from "../domain/playReading.mjs";
import { carryOnVerdict, rankCarryOn, seriesKey, localEpoch } from "../domain/carryOnRules.mjs";
import { readContinueRules, continueVerdict, BUILT_IN_CONTINUE_RULES } from "../domain/continuePolicy.mjs";
import { isSpotFinished, compareTimestamps, timestampEpoch, newestFirst, fleetIdOf } from "../../../../../__capabilities/playback/server/spot-history.mjs";
import {
  continueSettings,
  continueCandidates,
  isLongFormAudio,
  collapsesIntoParent,
  judgeContinueGroup,
  reviewDecision,
  isContinueTextKind,
} from "../domain/continueListening.mjs";
import { withPlace } from "../domain/continuePlace.mjs";
import { canonicalTextId, textKindOf, textProgressKey, scriptureProgressKey } from "../../../../../__capabilities/content-catalog/server/domain/text/textIds.mjs";
import { libraryKindMap, libraryKindOf } from "../../../../../__capabilities/content-catalog/server/queue-policy.mjs";
import { artOf, withArt } from "../../../../../__capabilities/content-catalog/server/media-terms.mjs";
import { audioFamilyOf } from "../../../../../__capabilities/content-catalog/server/media-terms.mjs";

/** The metadata a media description reads (media kinds spec), copied off a catalog item. */
const MEDIA_FACT_KEYS = ['labels', 'mediaKind', 'libraryKind', 'librarySectionID', 'librarySectionTitle', 'defaultKind',
  'mediaTerms', 'itemIndex', 'number', 'itemCount', 'parentIndex', 'discCount', 'series', 'year', 'capturedAt',
  'localDateTime', 'relations', 'width', 'height', 'thumbRatio', 'artShape', 'type'];
function mediaFactsOf(item) {
  const meta = item?.metadata || {};
  const metadata = {};
  for (const key of MEDIA_FACT_KEYS) if (meta[key] != null) metadata[key] = meta[key];
  return { mediaType: item?.mediaType ?? meta.mediaType ?? null, thumbnail: item?.thumbnail ?? item?.imageUrl ?? null, duration: item?.duration ?? null, metadata };
}
import { itemName } from "#shared/contracts/media/itemName.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';

const DEFAULT_DESCRIBE_TIMEOUT_MS = 4000;
const DEFAULT_DESCRIBE_TTL_MS = 5 * 60 * 1000;
// "The catalog has no such item" is remembered briefly; a FAILED lookup
// (timeout, server down) is not remembered at all.
const NOT_FOUND_TTL_MS = 10 * 1000;
// A lookup with no answer after this long is taken for lost, and asked again.
const LOOKUP_ABANDONED_MS = 30 * 1000;
// A book whose parts could not be listed (a loan that will not open, a slow
// fulfillment) is not asked again for this long: each try can spend half a
// request's budget.
const PARTS_FAILED_TTL_MS = 30 * 1000;
// Whole-request budget for display/next-episode lookups. Past it, entries
// are returned with null display fields rather than waiting on the server.
const DEFAULT_REQUEST_DEADLINE_MS = 8000;
// Media-server requests serialize; more in flight only queues them there.
const DESCRIBE_CONCURRENCY = 4;
// Lookups nobody waits for have lanes of their own, beside the requests'.
const BEHIND_CONCURRENCY = 2;
const NEXT_EPISODE_OFFERS = 8;
// Finished items looked up in search of episodes. Type is only known after a
// lookup, so a run of finished songs must not hide the episode behind them.
const NEXT_EPISODE_LOOKUPS = 24;
// Sites outside the house (`outsideSources`): one lookup takes seconds. They have
// lanes of their own (they used to hold the media server's), and carry on waits this
// long for all of them together.
const OUTSIDE_WAIT_MS = 1500;
// A lookup that failed is not asked again by carry on for this long.
const FAILED_LOOKUP_REST_MS = 60 * 1000;
// Once the first carry on since the start is done, one waits only this long for
// decoration (a title, a picture); until it comes, the ledger's words are used.
const CARRY_ON_WAIT_MS = 75;
// What was played this recently is waited for up to the request's deadline.
const PLAYED_LATELY_MS = 60 * 60 * 1000;
// Audio whose library says whether it is a book's chapter or a song.
const LIBRARY_DECIDES_TYPES = new Set(['track', 'audio', 'audiobook', 'podcast']);
// Items and lists remembered, each; the oldest goes first.
const REMEMBERED_MAX = 5000;
const SLOW_BUILD_MS = 1000;
const RECENT_LEDGER_DAYS = 14;
// For a caller with content limits, this many times the rows are read, so what is hidden leaves room.
const LIMITED_READ = 3;
// No limits on anyone: every answer is the household's.
const NO_LIMITS = Object.freeze({ factsOf: () => null, permitted: async (rows) => rows, limited: () => false, unrestricted: (fn) => fn() });
// History: the window and the sittings returned, and how many of each sitting's
// items are described (a catalog lookup each on a cold cache). The ledger keeps
// 90 days, so a longer window reads nothing more.
const HISTORY_DAYS = 14;
const HISTORY_MAX_DAYS = 90;
const HISTORY_SITTINGS = 60;
const HISTORY_DESCRIBED_ITEMS = 3;
// Carry on: candidates read before ranking (dropped ones must not starve the
// list), the ledger window that says what kind each play was, and the window
// momentum counts in.
const CARRY_ON_CANDIDATES = 40;
const CARRY_ON_LEDGER_DAYS = 45;
const MOMENTUM_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
// Songs are replayed, not resumed: a half-played track is not "carry on".
const NOT_RESUMABLE_TYPES = new Set(['track']);
// Continue listening: unfinished records looked at per answer (newest first).
// Each costs a catalog lookup on a cold cache, a book's part list one more.
const CONTINUE_SCAN = 60;
// Text items (scripture chapters, talks, poems) older than that window are looked at
// too, up to this many: the household's video and music progress would otherwise
// keep every chapter out of the newest 60 (2026-12-01: the newest text record was
// candidate 279 of 692). Their lookups are local files, not the media server.
const TEXT_CONTINUE_SCAN = 24;

function clampLimit(value, fallback, max = 200) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

/** Keep an answer as the newest, letting the oldest go past `max`. */
function remember(map, key, value, max) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
}

/** Whether what the ledger wrote of an item leaves open which row it is, or whether it is one. */
function leavesRowOpen(written) {
  if (!written?.type) return true;
  if (written.type === 'episode') return !written.parentId;
  return LIBRARY_DECIDES_TYPES.has(written.type)
    && !(written.libraryKind || written.librarySectionID || written.librarySectionTitle);
}

function listItemsOf(list) {
  if (Array.isArray(list)) return list;
  if (Array.isArray(list?.children)) return list.children;
  if (Array.isArray(list?.items)) return list.items;
  return [];
}

/** A parent id as a content id ("123" beside "plex:456" → "plex:123"). */
function qualifyId(id, contentId) {
  if (id === undefined || id === null || id === '') return null;
  const value = String(id);
  return value.includes(':') ? value : `${String(contentId).split(':')[0]}:${value}`;
}

/**
 * scripture / talk / poem for the id of one chapter, talk or poem, else null: a
 * hymn, and the container-shaped keys older progress holds (`talk:ldsgc202510`,
 * `scripture:nt`, `readalong:scripture/kjvf`), which keep their old treatment.
 */
function continueTextKindOf(contentId) {
  const kind = textKindOf(contentId);
  if (!isContinueTextKind(kind)) return null;
  const id = canonicalTextId(contentId);
  if (kind === 'scripture') return scriptureProgressKey(id) ? kind : null;
  if (kind === 'talk') return id.slice('talk:'.length).split('/').length === 3 ? kind : null;
  return id.slice('readalong:poetry/'.length).split('/').length === 2 ? kind : null;
}

function localIdOf(id) {
  const value = String(id ?? '');
  const colon = value.indexOf(':');
  return colon >= 0 ? value.slice(colon + 1) : value;
}

/**
 * "query:tabernacle-songs" → "Tabernacle songs": a readable stand-in while the catalog
 * has not answered. Null for an id that spells no words (a number, a video's code).
 */
function nameFromId(contentId) {
  const words = localIdOf(contentId).split('/').pop().split(/[-_]/);
  if (!words.every((word) => /^([a-z]+|\d+)$/.test(word)) || !/^[a-z]/.test(words[0])) return null;
  const name = words.join(' ');
  return name[0].toUpperCase() + name.slice(1);
}

/** A saved place as a sitting tells it: with the device it is on when that is another one. */
function placeSeenFrom(sittingDevice, place) {
  if (!place) return null;
  const { deviceId, playhead, duration, finished } = place;
  return { playhead, duration, finished, ...(deviceId && deviceId !== sittingDevice && playhead > 0 ? { deviceId } : {}) };
}

export class HouseholdMediaMemoryService {
  #progressMemory;
  #listsStore;
  #catalog;
  #mark;
  #nowPlaying;
  #nowTimestamp;
  #clock;
  #logger;
  #describeTimeoutMs;
  #runtime;
  #playLedger;
  #describeTtlMs;
  #requestDeadlineMs;
  #continueConfig;
  #libraryKinds;
  #textCollections;
  #playReadingConfig;
  #screenAliases;
  #screenPlaces;
  #householdMember;
  #timezone;
  #progressTimeZone;
  /** @type {WeakMap<Object, string|null>} each Continue row's newest part's lastDevice (where it was last heard) */
  #rowDevice = new WeakMap();
  // A Continue row → the display of the part it plays (its media facts describe the row).
  #rowDisplay = new WeakMap();
  // A cached display → the media facts of its item (kept apart so other lists never send them).
  #displayMedia = new WeakMap();
  #mediaDescriber = null;
  /**
   * What containers hold, by id: a book's parts; the episodes of a season and the seasons
   * of a show. `known`: {at, ttl?, value, failed?, old?, reading?} (`old`: not read again since it went
   * stale; `reading`: that read is under way); `running`: reads under way, {at, answer}.
   */
  #parts = { known: new Map(), running: new Map() };
  #episodes = { known: new Map(), running: new Map() };
  // Lookups asked for behind an answer (content ids) and when one last failed.
  #asking = new Set();
  #failedAt = new Map();
  // Whether a carry on has been built since the start (the first one waits for the catalog).
  #carryOnSettled = false;
  // What carry on's sources last said, for when one cannot be read.
  #lastGood = new Map();
  #outsideSources;
  #chapterWindowOf;
  #completionRules;
  #callerContent;
  #rememberedMax;
  /** @type {Map<string, {at:number, ttl:number, value:Object|null, facts:Object|null}>} `facts`: what a caller's limits read of it */
  #describeCache = new Map();
  // Lookups under way, by content id: { at, answer }. See #lookUp.
  #lookups = new Map();
  // Who wants to hear that the household list changed (the day's picks).
  #listChanged = new Set();
  /** Lookup lanes: the house's own sources and the slow ones outside it, each with one for lookups nobody waits for. */
  #lanes = {
    house: { size: DESCRIBE_CONCURRENCY, active: 0, waiters: [] },
    outside: { size: DESCRIBE_CONCURRENCY, active: 0, waiters: [] },
    houseBehind: { size: BEHIND_CONCURRENCY, active: 0, waiters: [] },
    outsideBehind: { size: BEHIND_CONCURRENCY, active: 0, waiters: [] },
  };

  /**
   * @param {Object} deps
   * @param {{listAllProgress: Function}} deps.progressMemory
   * @param {import('./ports/IHouseholdMediaListsDatastore.mjs').IHouseholdMediaListsDatastore} deps.listsStore
   * @param {Object} deps.contentCatalog - resolveSource / getItem / getList
   * @param {{execute: Function}} deps.markContentWatched
   * @param {{list: Function}|null} [deps.nowPlaying] - live screen state; null = unknown
   * @param {Function} deps.nowTimestamp - same stamp format progress records use
   * @param {{now: Function}} [deps.clock]
 * @param {{withDeadline: Function}} [deps.runtime]
   */
  constructor({
    progressMemory,
    listsStore,
    contentCatalog,
    markContentWatched,
    nowPlaying = null,
    nowTimestamp,
    clock = Date,
    logger = console,
    describeTimeoutMs = DEFAULT_DESCRIBE_TIMEOUT_MS,
    describeTtlMs = DEFAULT_DESCRIBE_TTL_MS,
    // { withDeadline(promise, ms, message) } — bounds each catalog lookup.
    // Injected (timers live in adapters); absent = unbounded.
    runtime = null,
    // PlayLedgerRecorder — per-screen start history; null = progress only.
    playLedger = null,
    // Overall budget for one recent()/carryOn() call's catalog lookups.
    carryOnDeadlineMs = DEFAULT_REQUEST_DEADLINE_MS,
    // () => household media config `continue` ({minListenedMin, unplayedDays}).
    continueConfig = () => null,
    // { ruleFor(namespace, duration) }: when each library counts something as finished
    // (household media config `watch_completion`); absent = 90% for all.
    completionRules = null,
    // () => household media config `play_on_demand.library_kinds` (books / talks / music).
    libraryKinds = () => null,
    // The text: source ({containerOf(id)}), or a function answering it: the book,
    // conference or poem collection a text item's Continue row is (spec 8.4, B9).
    textCollections = null,
    // () => the household media config, read for `play_reading.app_screens`
    // (screens that belong to an app, for plays recorded before contexts).
    playReadingConfig = () => null,
    // (deviceId, householdId) => the screen's id plus its merged duplicates
    // (ScreenRegistryService.aliasesOf); absent = the id alone.
    screenAliases = null,
    // (householdId) => {screen id (and merged duplicate) → {id, name, shortName?, preposition?}}
    // (ScreenRegistryService.places): Continue rows name the device they last played on.
    // Absent = no rows are placed.
    screenPlaces = null,
    // (userId, householdId|null) => {name} when the user is a member of that
    // household (null = the default one) with a name, else null. History names
    // only these; anyone else is left out of a sitting's audience and label.
    householdMember = null,
    // () => the IANA timezone the ledger's `localTime` stamps are written in.
    timezone = null,
    // The IANA zone progress records' bare `lastPlayed` stamps are written in (nowTimestamp's):
    // recent rows then carry `lastPlayedAt`, ISO with its offset. Absent = no `lastPlayedAt`.
    progressTimeZone = null,
    // content-catalog MediaDescriber: Continue rows carry terms, relations and art (media
    // kinds spec). Absent = rows as before.
    mediaDescriber = null,
    // Content sources that are sites outside the house, slow to describe an item.
    outsideSources = [],
    // (contentId) => {start, end} in seconds of a chapter of a recording (`plex:1#4`), else null:
    // History plays that chapter again, not the recording.
    chapterWindowOf = () => null,
    rememberedMax = REMEMBERED_MAX,
    // content-catalog createCallerContent: what is remembered is read without anyone's
    // limits, and every answer is checked for the current caller. Absent = no limits.
    callerContent = NO_LIMITS,
  }) {
    if (typeof progressMemory?.listAllProgress !== 'function') throw new TypeError('HouseholdMediaMemoryService requires progressMemory.listAllProgress');
    if (!listsStore) throw new TypeError('HouseholdMediaMemoryService requires listsStore');
    if (typeof nowTimestamp !== 'function') throw new TypeError('HouseholdMediaMemoryService requires nowTimestamp');
    this.#progressMemory = progressMemory;
    this.#listsStore = listsStore;
    this.#catalog = contentCatalog;
    this.#mark = markContentWatched;
    this.#nowPlaying = nowPlaying;
    this.#nowTimestamp = nowTimestamp;
    this.#rememberedMax = rememberedMax;
    this.#callerContent = callerContent;
    this.#clock = clock;
    this.#logger = logger;
    this.#describeTimeoutMs = describeTimeoutMs;
    this.#describeTtlMs = describeTtlMs;
    this.#runtime = runtime;
    this.#playLedger = playLedger;
    this.#requestDeadlineMs = carryOnDeadlineMs;
    this.#continueConfig = typeof continueConfig === 'function' ? continueConfig : () => null;
    this.#completionRules = completionRules;
    this.#libraryKinds = typeof libraryKinds === 'function' ? libraryKinds : () => null;
    this.#mediaDescriber = typeof mediaDescriber?.describe === 'function' ? mediaDescriber : null;
    this.#textCollections = typeof textCollections === 'function' ? textCollections : () => textCollections;
    this.#playReadingConfig = typeof playReadingConfig === 'function' ? playReadingConfig : () => null;
    this.#screenAliases = typeof screenAliases === 'function' ? screenAliases : async (id) => [id];
    this.#screenPlaces = typeof screenPlaces === 'function' ? screenPlaces : null;
    this.#householdMember = typeof householdMember === 'function' ? householdMember : () => null;
    this.#timezone = typeof timezone === 'function' ? timezone : () => null;
    this.#progressTimeZone = typeof progressTimeZone === 'string' && progressTimeZone ? progressTimeZone : null;
    this.#outsideSources = new Set(outsideSources);
    this.#chapterWindowOf = chapterWindowOf;
  }

  /** Whether watched/unwatched marks are wired (the router answers 501 if not). */
  get canMarkWatched() {
    return Boolean(this.#mark);
  }

  #budget() {
    // `degraded` turns true when a lookup ran out of time or failed, so a
    // caller can say its display fields are incomplete (not "not found").
    return { deadlineAt: this.#clock.now() + this.#requestDeadlineMs, degraded: false };
  }

  /**
   * Listen for household-list changes (removal, restore, watched marks, review decisions).
   * @param {(change: {householdId: string|null, reason: string, id: string}) => void} listener
   * @returns {() => void} unsubscribe
   */
  onListChanged(listener) {
    if (typeof listener !== 'function') return () => {};
    this.#listChanged.add(listener);
    return () => this.#listChanged.delete(listener);
  }

  /**
   * Which of these the current caller may see. Every answer of this service goes through it;
   * for others that show ids or titles of their own (the ledger's, the day's picks).
   * @param {string[]} contentIds
   * @param {{degraded: boolean}} [answer] - marked `degraded` when some could not be checked in time (hidden for now)
   * @returns {Promise<Set<string>>}
   */
  async permittedIds(contentIds, answer = {}) {
    const unique = [...new Set((contentIds || []).filter((id) => typeof id === 'string' && id))];
    if (!this.#callerContent.limited()) return new Set(unique);
    const budget = this.#budget();
    const factsOf = (id) => this.#describeCache.get(id)?.facts ?? null;
    const kept = await this.#callerContent.permitted(unique.map((id) => ({ id, facts: factsOf(id) })), {
      factsFor: async (id) => { await this.#describe(id, budget); return factsOf(id); },
      unanswered: () => { budget.degraded = true; },
    });
    if (budget.degraded) answer.degraded = true;
    return new Set(kept.map(({ id }) => id));
  }

  /** Run `fn` for the household: what it reads is kept for everyone, so nobody's limits apply. Check the answer. */
  forHousehold(fn) {
    return this.#callerContent.unrestricted(fn);
  }

  /** The rows whose every id (`idsOf`) the current caller may see. */
  async #onlyPermitted(rows, idsOf, answer) {
    if (!this.#callerContent.limited()) return rows;
    const allowed = await this.permittedIds(rows.flatMap(idsOf), answer);
    return rows.filter((row) => idsOf(row).every((id) => !id || allowed.has(id)));
  }

  /** What something was started from, as the caller may be told: a hidden list, or one that cannot be judged, has no id and no name. */
  async #shownStarts(starts, answer) {
    if (!this.#callerContent.limited()) return (from) => from;
    const allowed = await this.permittedIds(starts.map((from) => from?.id), answer);
    return (from) => (!from || allowed.has(from.id) ? from : { ...from, id: null, name: null });
  }

  #emitListChanged(change) {
    for (const listener of [...this.#listChanged]) {
      try { listener(change); } catch (error) {
        this.#logger.warn?.('media.household-list.listener_failed', { reason: change.reason, error: error.message });
      }
    }
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  async recent({ householdId, limit } = {}) {
    const [records, removed, plays] = await Promise.all([
      this.#records(),
      this.#listsStore.loadRemoved(householdId),
      this.#ledgerPlays({ from: new Date(this.#clock.now() - RECENT_LEDGER_DAYS * DAY_MS).toISOString() }),
    ]);
    const zone = this.#progressTimeZone;
    const max = clampLimit(limit, 24);
    const entries = buildHouseholdRecent(records, {
      removed, plays, limit: this.#callerContent.limited() ? max * LIMITED_READ : max,
      lastPlayedAt: zone ? (stamp) => stampIso(stamp, zone) : null,
    });
    const budget = this.#budget();
    const described = await this.#onlyPermitted(await this.#withDisplay(entries, budget), (item) => [item.contentId], budget);
    const items = described.slice(0, max).map((item) => withArt(item));
    return { items, degraded: budget.degraded };
  }

  /**
   * Carry on: only plays someone would resume (not an app's, a routine's, a
   * song, a clip, a finished or a stale spot), one per series, ranked by
   * recency, time put in, momentum, fit and this screen (domain/carryOnRules.mjs).
   * The same as rankCarryOnBuild(await carryOnBuild()).
   * @param {{householdId?: string, limit?: number|string, deviceId?: string|null}} [q] - `deviceId`: the
   *   asking screen; its spots rank a little higher
   */
  async carryOn({ householdId, limit, deviceId = null } = {}) {
    const build = await this.carryOnBuild({ householdId, limit });
    const ranked = await this.rankCarryOnBuild(build, { householdId, deviceId, limit });
    // Each row names the device it was left on when that is not the asking one (the phone's Continue watching).
    const place = await this.#placer({ householdId, deviceId, live: build.live });
    return {
      ...ranked,
      items: ranked.items.map((item) => withArt(place(item, item.playedOn?.deviceId ?? null))),
      nowOn: ranked.nowOn.map((item) => withArt(item)),
    };
  }

  /**
   * The screen-independent part of carry on: candidates described, `nowOn`, and
   * what the ledger says of each play (its kind, each series' momentum). Rank it
   * per screen. Progress, the ledger, removals and what is on now are read on
   * every call; a source that cannot be read keeps what it last said (`degraded`).
   * @returns {Promise<{candidates: Object[], nowOn: Object[], nowPlayingKnown: boolean, degraded: boolean,
   *   reading: {latestKind: Map<string,string>, latestRow: Map<string,Object>, momentum: Map<string,number>, ledgerRows: number}}>}
   */
  async carryOnBuild({ householdId, limit } = {}) {
    const max = clampLimit(limit, 20);
    const started = this.#clock.now();
    const budget = { ...this.#budget(), lastKnownFirst: true, unanswered: new Set() };
    const [records, removed, live, reading, decisions] = await Promise.all([
      this.#recordsOrLast(budget),
      this.#orLast(`removed|${householdId ?? ''}`, budget, () => this.#listsStore.loadRemoved(householdId)),
      this.#readNowPlaying(),
      this.#playReading(budget),
      this.#orLast(`decisions|${householdId ?? ''}`, budget, (last) => this.#loadDecisions(householdId, { strict: Boolean(last) })),
    ]);
    const now = this.#clock.now();
    budget.decorationDeadlineAt = this.#carryOnSettled ? Math.min(budget.deadlineAt, now + CARRY_ON_WAIT_MS) : budget.deadlineAt;
    budget.playedLately = new Set(records.filter((r) => timestampEpoch(r.lastPlayed) >= now - PLAYED_LATELY_MS).map((r) => r.contentId));
    budget.outsideDeadlineAt = Math.min(budget.deadlineAt, now + OUTSIDE_WAIT_MS);
    budget.ledger = reading.latestRow;
    // Unfinished items and next episodes compete on recency (the time the
    // spot was left / the previous episode was finished), so a series the
    // household is in the middle of is never crowded out by old leftovers.
    // Display lookups hit the media server (whose requests serialize), so only
    // the newest few times the limit are described; songs filtered out of
    // those leave room without a second pass.
    const { items, nowOn } = buildCarryOn(records, { removed, nowPlaying: live.list, limit: Math.max(max * 3, CARRY_ON_CANDIDATES) });
    // Long audio (books, talks) is Continue listening's answer, the same one the
    // phone reads: listened, one row per book. It is left out of the plain list.
    const kinds = this.#kinds();
    const playing = new Set((live.list || []).map((np) => np.contentId));
    const [continued, described, next, nowOnDescribed] = await Promise.all([
      this.#continueRows(records, removed, decisions, budget, reading.latestKind),
      this.#withDisplay(items, budget),
      this.#nextEpisodes(records, removed, live.list, Math.min(max, NEXT_EPISODE_OFFERS), budget),
      this.#withDisplay(nowOn, budget),
    ]);
    // A chapter, talk or poem leaves the plain list only when it is folded into a
    // Continue row (its book's); otherwise it stays as it was.
    const unfinished = described
      .filter((item) => !NOT_RESUMABLE_TYPES.has(item.type))
      .filter((item) => !isLongFormAudio(item, this.#kindOf(item, kinds)))
      .filter((item) => !continued.foldedTextIds.has(item.contentId))
      .map((item) => ({ item, at: item.spots?.[0]?.lastPlayed ?? item.lastPlayed }));
    const listening = continued
      .rows
      .filter((row) => !playing.has(row.playContentId))
      .map((row) => ({ item: this.#asCarryOnEntry(row), at: row.lastPlayed }));
    const nextEpisodes = next.map((item) => ({ item, at: item.afterPlayedAt }));
    // Why each play happened (continuePolicy.mjs): an item left out keeps its
    // verdict (rankCarryOn drops it, saying why); a list it was queued from is
    // offered in its place, once.
    // An item is a row only once it has a name (itemName): one still asked for is `unresolved`
    // (counted, not shown), one nothing names is `gone`.
    const named = [...unfinished, ...listening, ...nextEpisodes].map(({ item, at }) => {
      if (budget.unanswered.has(item.playContentId ?? item.contentId)) return { item: { ...item, unresolved: true }, at };
      return { item: itemName(item) ? item : { ...item, gone: true }, at };
    });
    const judged = this.#judgeCandidates(named, reading.latestRow);
    const parents = (await this.#withDisplay(this.#parentEntries(judged, removed), budget))
      .map((entry) => ({ ...entry, title: entry.title ?? entry.fromName ?? nameFromId(entry.contentId), type: entry.type ?? entry.from.kind }))
      // Never an id for a name: a list nothing can name is left out of this answer.
      .filter((entry) => entry.title)
      .map(({ fromName, ...entry }) => ({ item: entry, at: entry.lastPlayed }));
    const [allowed, shownNow] = await Promise.all([
      this.#onlyPermitted([...judged, ...parents], ({ item }) => [item.contentId, item.playContentId], budget),
      this.#onlyPermitted(nowOnDescribed, (item) => [item.contentId], budget),
    ]);
    const candidates = newestFirst(allowed, ({ at }) => at)
      .slice(0, Math.max(max, CARRY_ON_CANDIDATES))
      .map(({ item }) => item);
    this.#carryOnSettled = true;
    const data = { householdId: householdId ?? null, ms: this.#clock.now() - started, candidates: candidates.length, degraded: budget.degraded };
    if (data.ms >= SLOW_BUILD_MS || typeof this.#logger.sampled !== 'function') this.#logger.info?.('media.carry-on.built', data);
    else this.#logger.sampled('media.carry-on.built', data, { maxPerMinute: 2, aggregate: true });
    return { candidates, nowOn: shownNow, nowPlayingKnown: live.known, degraded: budget.degraded, reading, live };
  }

  /** Have the catalog's answers ready before anyone asks (after a start). Never throws. */
  async warmCarryOn(householdId) {
    try {
      await this.carryOnBuild({ householdId });
    } catch (error) {
      this.#logger.warn?.('media.carry-on.warm_failed', { error: error.message });
    }
  }

  /** Forget what carry on's sources last said (a test fixture's reset). */
  forgetLastReads() {
    this.#lastGood.clear();
  }

  /** `read(last)`, or what the source last said when it fails (`degraded`). With nothing said yet, the failure. */
  async #orLast(source, budget, read) {
    const last = this.#lastGood.get(source);
    try {
      const value = await read(last);
      this.#lastGood.set(source, value);
      return value;
    } catch (error) {
      if (last === undefined) throw error;
      budget.degraded = true;
      this.#logger.warn?.('media.carry-on.source_kept_last', { source: source.split('|')[0], error: error.message });
      return last;
    }
  }

  /**
   * Qualify and rank a carry-on build for one screen. Cheap (no catalog
   * lookups): the asking screen's aliases and the rules. An item with no ledger
   * row is kept, so nothing vanishes for lack of history.
   * @param {Awaited<ReturnType<HouseholdMediaMemoryService['carryOnBuild']>>} build
   * @param {{householdId?: string, deviceId?: string|null, limit?: number|string}} [q]
   * @returns {Promise<{items: Object[], unresolved: number, nowOn: Object[], nowPlayingKnown: boolean, degraded: boolean}>}
   */
  async rankCarryOnBuild(build, { householdId, deviceId = null, limit } = {}) {
    const max = clampLimit(limit, 20);
    const candidates = build?.candidates || [];
    const latestKind = build?.reading?.latestKind || new Map();
    const momentum = build?.reading?.momentum || new Map();
    const thisScreenIds = await this.#screenIdsOf(deviceId, householdId);
    const { items: ranked, dropped } = rankCarryOn(candidates, {
      now: this.#nowTimestamp(),
      // A Continue listening row is a book: its plays are its parts'.
      kindOf: (id, entry) => latestKind.get(entry?.playContentId ?? id) ?? null,
      thisScreenIds,
      momentumOf: (key) => momentum.get(key) ?? 0,
      limit: max,
    });
    // Judged and ranked like the others, so the count is of rows that may still come.
    const items = ranked.filter((item) => !item.unresolved);
    const unresolved = ranked.length - items.length;
    const byReason = {};
    for (const { reason } of dropped) byReason[reason] = (byReason[reason] ?? 0) + 1;
    const data = {
      householdId: householdId ?? null, deviceId: deviceId ?? null, candidates: candidates.length,
      kept: items.length, unresolved, dropped: byReason, ledgerRows: build?.reading?.ledgerRows ?? 0,
    };
    // Every start-page load ranks, and nearly every ranking drops a same-series part,
    // so a line is worth an info only when it left a play out for its kind (an app,
    // a routine, a test): that is the judgement worth reading later.
    if (dropped.some(({ reason }) => String(reason).startsWith('kind:'))) this.#logger.info?.('media.carry-on.ranked', data);
    else if (typeof this.#logger.sampled === 'function') this.#logger.sampled('media.carry-on.ranked', data, { maxPerMinute: 6, aggregate: true });
    else this.#logger.debug?.('media.carry-on.ranked', data);
    return {
      items: await this.#withoutHiddenSources(items),
      // What was left out and why (`kind:app`, `stale`, `same-series`, ...):
      // Something for now must not offer what carry on left out for its kind.
      dropped,
      // Rows left out because their lookup has not answered: they may be there on the next read.
      unresolved,
      nowOn: build?.nowOn || [],
      nowPlayingKnown: build?.nowPlayingKnown === true,
      degraded: build?.degraded === true,
    };
  }

  /** An offer the caller may see can come from an item they may not (the episode before it, the item of a list): not named. */
  async #withoutHiddenSources(items) {
    if (!this.#callerContent.limited()) return items;
    const allowed = await this.permittedIds(items.flatMap((item) => [item.after, item.from?.contentId]));
    return items.map((item) => ({
      ...item,
      ...(item.after && !allowed.has(item.after) ? { after: null } : {}),
      ...(item.from?.contentId && !allowed.has(item.from.contentId) ? { from: { ...item.from, contentId: null } } : {}),
    }));
  }

  /**
   * Continue listening (lookup spec §13): long audio really heard, one row per
   * book or series, newest first. Undecided legacy rows are included (flagged
   * `legacy`) so nothing disappears before a person decides; `reviewCount` says
   * how many there are.
   * @returns {Promise<{items: Object[], reviewCount: number, minListenedMin: number, degraded: boolean}>}
   */
  async continueListening({ householdId, limit, deviceId = null } = {}) {
    const max = clampLimit(limit, 20);
    const budget = this.#budget();
    const [records, removed, decisions, reading, live] = await Promise.all([
      this.#records(),
      this.#listsStore.loadRemoved(householdId),
      this.#loadDecisions(householdId),
      this.#playReading(),
      this.#readNowPlaying(),
    ]);
    const { rows: all, minListenedMin } = await this.#continueRows(records, removed, decisions, budget, reading.latestKind);
    const rows = await this.#onlyPermitted(all, (row) => [row.contentId, row.playContentId], budget);
    // Each row names the device its newest part was last heard on, when that is not the asking device.
    const place = await this.#placer({ householdId, deviceId, live });
    return {
      items: rows.slice(0, max).map((row) => this.#withMedia(place(row, this.#rowDevice.get(row) ?? null), row)),
      reviewCount: rows.filter((row) => row.legacy).length,
      minListenedMin,
      degraded: budget.degraded,
    };
  }

  /** The undecided legacy rows: progress from before listened time was measured. */
  async continueReview({ householdId } = {}) {
    const budget = this.#budget();
    const [records, removed, decisions, reading] = await Promise.all([
      this.#records(),
      this.#listsStore.loadRemoved(householdId),
      this.#loadDecisions(householdId),
      this.#playReading(),
    ]);
    const { rows } = await this.#continueRows(records, removed, decisions, budget, reading.latestKind);
    const legacy = rows.filter((row) => row.legacy);
    const items = await this.#onlyPermitted(legacy, (row) => [row.contentId, row.playContentId], budget);
    return { items, degraded: budget.degraded };
  }

  /**
   * Decide legacy rows: `keep` makes the row a normal Continue entry, `clear`
   * takes it out (until it is heard for the threshold again). `all` decides
   * every undecided legacy row at once.
   * @param {{householdId?: string, contentId?: string, all?: boolean, decision: 'keep'|'clear'}} input
   * @returns {Promise<{decided: string[], decision: string}>}
   */
  async decideContinueReview({ householdId, contentId = null, all = false, decision } = {}) {
    const at = this.#nowTimestamp();
    const entry = reviewDecision(decision, at);
    if (!entry) throw new ValidationError('decision must be keep or clear', { code: 'INVALID_DECISION', field: 'decision' });
    let ids;
    if (all) {
      ids = (await this.continueReview({ householdId })).items.map((row) => row.contentId);
    } else {
      const id = typeof contentId === 'string' ? contentId.trim() : '';
      if (!id) throw new ValidationError('contentId is required', { code: 'MISSING_ID', field: 'contentId' });
      ids = [id];
    }
    if (ids.length) {
      // A list that cannot be read is never written over.
      const decisions = await this.#loadDecisions(householdId, { strict: true });
      for (const id of ids) decisions[id] = entry;
      await this.#listsStore.saveContinueDecisions(decisions, householdId);
    }
    this.#logger.info?.('media.continue.review_decided', { householdId: householdId ?? null, decision, count: ids.length, all: !!all });
    for (const id of ids) this.#emitListChanged({ householdId: householdId ?? null, reason: `review-${decision}`, id });
    return { decided: ids, decision };
  }

  /**
   * History (job 6): the ledger's plays over `days`, grouped into sittings
   * (groupSittings: one screen, kind and container, close in time), newest
   * first. Plays that are not household use are left out. Removal is applied
   * after grouping: an item removed from the household list at or after its
   * play leaves its sitting (a sitting left empty goes), so a removal never
   * splits a sitting in two. What the caller may not see is left out before grouping, so no
   * count, time or name of a sitting tells of it. Each sitting is named server-side (sittingLabel);
   * the first few items of each are described from the catalog, newest
   * sittings first, each content id once. An item's newest play carries its saved place
   * (`place`): an older play of it got to a place nobody kept, and a song has none, as in
   * carry on. An item that is on a device now says so on that device's newest play of it (`now`: 'playing' or
   * 'paused'). `played`: the order of the plays, when an item came round again. `devices`
   * in the answer names every device of the window, also those whose sittings did not fit in `limit` (`more`: some did not); `devices` in the question asks for some only.
   * `audience` keeps only members of
   * this household. `tz` is the timezone the `localTime` stamps are in.
   * @param {{householdId?: string, days?: number|string, limit?: number|string, devices?: string}} [q] - `devices`: ids, a comma between them
   * @returns {Promise<{sittings: Object[], devices: string[], more: boolean, tz: string|null, degraded: boolean}>}
   */
  async history({ householdId, days, limit, devices } = {}) {
    const window = clampLimit(days, HISTORY_DAYS, HISTORY_MAX_DAYS);
    const max = clampLimit(limit, HISTORY_SITTINGS);
    const tz = this.#readTimezone();
    if (!this.#playLedger) return { sittings: [], devices: [], more: false, tz, degraded: false };
    const only = typeof devices === 'string' && devices ? new Set(devices.split(',')) : null;
    const budget = this.#budget();
    const [plays, removed, places, { list: playing }] = await Promise.all([
      this.#ledgerPlays({ from: new Date(this.#clock.now() - window * DAY_MS).toISOString() }),
      this.#listsStore.loadRemoved(householdId),
      this.#savedPlaces(budget),
      this.#readNowPlaying(),
    ]);
    const appScreens = this.appScreens();
    const all = [];
    const shown = await this.#onlyPermitted(plays, (row) => [row.contentId], budget);
    for (const sitting of groupSittings(shown, { appScreens })) {
      const items = sitting.items.filter((item) => !isHiddenByRemoval(removed, item.contentId, item.localTime ?? item.startedAt));
      if (!items.length) continue;
      all.push({ ...sitting, items, count: Math.max(items.length, sitting.count - (sitting.items.length - items.length)) });
    }
    const asked = only ? all.filter((sitting) => only.has(sitting.deviceId)) : all;
    const sittings = asked.slice(0, max);
    // Newest sittings first, each id once: when the budget runs out, the
    // older rows are the ones left without pictures.
    const wanted = [...new Set(sittings.flatMap((s) => s.items.slice(0, HISTORY_DESCRIBED_ITEMS).map((i) => i.contentId)))];
    const displays = new Map();
    await Promise.all(wanted.map(async (id) => { displays.set(id, await this.#describe(id, budget)); }));
    const members = new Map();
    const memberName = (userId) => {
      if (!members.has(userId)) members.set(userId, this.#memberName(userId, householdId));
      return members.get(userId);
    };
    const newest = new Map();
    const newestOn = new Map();
    const keyOn = (deviceId, contentId) => `${deviceId}\u0000${contentId}`;
    const lastStart = (item) => (item ? Date.parse(item.lastStartedAt ?? item.startedAt) || 0 : -1);
    for (const { deviceId, items } of all) {
      for (const item of items) {
        const on = keyOn(deviceId, item.contentId);
        if (lastStart(item) > lastStart(newest.get(item.contentId))) newest.set(item.contentId, item);
        if (lastStart(item) > lastStart(newestOn.get(on))) newestOn.set(on, item);
      }
    }
    const nowOn = new Map(playing.map((np) => [keyOn(np.deviceId, np.contentId), np.state === 'paused' ? 'paused' : 'playing']));
    const shownStart = await this.#shownStarts(sittings.map((sitting) => sitting.launchedFrom), budget);
    const out = sittings.map((sitting) => {
      const launchedFrom = shownStart(sitting.launchedFrom);
      const items = sitting.items.map((item, index) => {
        const display = index < HISTORY_DESCRIBED_ITEMS ? displays.get(item.contentId) ?? null : null;
        const type = display?.type ?? item.kind ?? null;
        const isNewest = newest.get(item.contentId) === item;
        const place = isNewest && !NOT_RESUMABLE_TYPES.has(type) ? placeSeenFrom(sitting.deviceId, places.get(item.contentId, this.#displayMedia.get(display)?.mediaType ?? type)) : null;
        const on = keyOn(sitting.deviceId, item.contentId);
        const now = newestOn.get(on) === item ? nowOn.get(on) : null;
        const segment = this.#chapterWindowOf(item.contentId);
        return {
          contentId: item.contentId,
          title: display?.title ?? item.title ?? null,
          thumbnail: display?.thumbnail ?? null,
          art: withArt({ thumbnail: display?.thumbnail ?? null, art: display?.art ?? null, type }).art,
          type,
          startedAt: item.startedAt,
          localTime: item.localTime ?? null,
          parentId: item.parentId ?? null,
          grandparentId: item.grandparentId ?? null,
          ...(display?.grandparentTitle ? { grandparentTitle: display.grandparentTitle } : {}),
          ...(display?.parentTitle ? { parentTitle: display.parentTitle } : {}),
          ...(type === 'episode' && display?.itemIndex != null ? { parentIndex: display.parentIndex, itemIndex: display.itemIndex } : {}),
          ...(place ? { place } : {}),
          ...(segment ? { segment } : {}),
          ...(now ? { now } : {}),
        };
      });
      const audience = sitting.audience
        .map((id) => ({ id, name: memberName(id) }))
        .filter((person) => person.name);
      const surface = sitting.surface ?? (sitting.kind === 'app' ? appScreens[sitting.deviceId] ?? null : null);
      const kept = new Set(items.map((item) => item.contentId));
      const played = sitting.played.filter((id) => kept.has(id)).filter((id, i, ids) => id !== ids[i - 1]);
      const described = { ...sitting, launchedFrom, surface, items, audience: audience.map((person) => person.id) };
      return {
        id: `${sitting.deviceId}|${sitting.startedAt}`,
        deviceId: sitting.deviceId,
        screenId: fleetIdOf(sitting.deviceId),
        kind: sitting.kind,
        surface,
        launchedFrom,
        origin: sitting.origin,
        startedAt: sitting.startedAt,
        lastStartedAt: sitting.lastStartedAt,
        localTime: sitting.localTime,
        count: sitting.count,
        label: sittingLabel(described, { appScreens, nameOf: memberName }),
        audience,
        items,
        ...(played.length > items.length ? { played } : {}),
      };
    });
    this.#logger.debug?.('media.history.read', {
      householdId: householdId ?? null, days: window, rows: plays.length, sittings: out.length,
      described: wanted.length, degraded: budget.degraded,
    });
    return { sittings: out, devices: [...new Set(all.map((sitting) => sitting.deviceId))], more: asked.length > max, tz, degraded: budget.degraded };
  }

  /** A member of this household's name; null for anyone else, or a member with no name. */
  #memberName(userId, householdId) {
    if (typeof userId !== 'string' || !userId) return null;
    let member = null;
    try { member = this.#householdMember(userId, householdId ?? null); } catch { member = null; }
    const name = typeof member?.name === 'string' ? member.name.trim() : '';
    return name || null;
  }

  #readTimezone() {
    try {
      const tz = this.#timezone();
      return typeof tz === 'string' && tz ? tz : null;
    } catch {
      return null;
    }
  }

  /**
   * Play-ledger query: starts by screen and/or time window, newest first.
   * @param {{deviceId?:string, from?:string, to?:string, limit?:number}} q
   */
  async plays({ deviceId = null, from = null, to = null, limit } = {}) {
    if (!this.#playLedger) return { items: [], ledger: false };
    const rows = await this.#playLedger.plays({ deviceId, from, to, limit: clampLimit(limit, 100, 1000), nowEpoch: this.#clock.now() });
    const items = await this.#onlyPermitted(rows, (row) => [row.contentId]);
    const shownStart = await this.#shownStarts(items.map((row) => row.context?.launchedFrom));
    return { items: items.map((row) => (row.context?.launchedFrom ? { ...row, context: { ...row.context, launchedFrom: shownStart(row.context.launchedFrom) } } : row)), ledger: true };
  }

  /**
   * Display fields for several content ids under one request budget — the
   * same cache, concurrency limit and deadlines as recent / carry on. A miss
   * maps to null; an item the caller may not see is not in the answer. For other household views (played earlier, suggestions).
   * @param {string[]} contentIds
   * @returns {Promise<Map<string, Object|null>>}
   */
  async describeMany(contentIds) {
    const budget = this.#budget();
    const unique = [...new Set((contentIds || []).filter((id) => typeof id === 'string' && id))];
    const found = new Map(await Promise.all(unique.map(async (id) => [id, await this.#describe(id, budget)])));
    const allowed = await this.permittedIds(unique);
    return new Map(unique.filter((id) => allowed.has(id)).map((id) => [id, found.get(id)]));
  }

  /**
   * What is on a screen right now (same sources as carry on's `nowOn`).
   * @returns {Promise<{known: boolean, list: Array<{deviceId, screenId, contentId, state, position}>}>}
   */
  async nowPlaying() {
    return this.#readNowPlaying();
  }

  /** The household's favourites, or with `device` that player's pins (never mixed). */
  async listFavourites(householdId, { device = null } = {}) {
    const items = await this.#shownFavourites(await this.#listsStore.loadFavourites(householdId), device);
    return { items: items.map((item) => withArt(item)) };
  }

  /** Favourites keep the title they were saved with, so they are checked like any other. */
  async #shownFavourites(all, device) {
    return this.#onlyPermitted(favouritesIn(all, device), (item) => [item.id]);
  }

  async listRemoved(householdId) {
    const removed = await this.#listsStore.loadRemoved(householdId);
    const items = Object.entries(removed).map(([id, entry]) => ({ id, removedAt: entry?.removedAt ?? null }));
    return { items: await this.#onlyPermitted(items, (item) => [item.id]) };
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  async addFavourite(householdId, entry) {
    let enriched = { ...(entry || {}) };
    if (!enriched.title || !enriched.thumbnail) {
      const display = enriched.id ? await this.#describe(String(enriched.id), this.#budget()) : null;
      enriched = {
        ...enriched,
        title: enriched.title ?? display?.title ?? null,
        thumbnail: enriched.thumbnail ?? display?.thumbnail ?? null,
        type: enriched.type ?? display?.type ?? null,
      };
    }
    const next = addFavourite(await this.#listsStore.loadFavourites(householdId), enriched, this.#nowTimestamp());
    await this.#listsStore.saveFavourites(next, householdId);
    const device = next[0].device ?? null;
    this.#logger.info?.('media.favourite.added', { householdId: householdId ?? null, id: next[0].id, kind: next[0].kind, device });
    const items = await this.#shownFavourites(next, device);
    // The list keeps the title for the household; the answer has only what the caller may see (or sent).
    const item = items.includes(next[0]) ? next[0] : { ...next[0], title: entry?.title ?? null, thumbnail: entry?.thumbnail ?? null, type: entry?.type ?? null };
    return { item, items };
  }

  async removeFavourite(householdId, id, device = null) {
    const before = await this.#listsStore.loadFavourites(householdId);
    const next = removeFavourite(before, id, device);
    if (next.length !== before.length) await this.#listsStore.saveFavourites(next, householdId);
    this.#logger.info?.('media.favourite.removed', { householdId: householdId ?? null, id, device: device ?? null, existed: next.length !== before.length });
    return { removed: next.length !== before.length, items: await this.#shownFavourites(next, device) };
  }

  async removeFromList(householdId, id) {
    const at = this.#nowTimestamp();
    const next = markRemoved(await this.#listsStore.loadRemoved(householdId), id, at);
    await this.#listsStore.saveRemoved(next, householdId);
    this.#logger.info?.('media.household-list.removed', { householdId: householdId ?? null, id });
    this.#emitListChanged({ householdId: householdId ?? null, reason: 'removed', id });
    return { id, removedAt: at };
  }

  async restoreToList(householdId, id) {
    const before = await this.#listsStore.loadRemoved(householdId);
    const existed = Object.prototype.hasOwnProperty.call(before, id);
    if (existed) await this.#listsStore.saveRemoved(restoreRemoved(before, id), householdId);
    this.#logger.info?.('media.household-list.restored', { householdId: householdId ?? null, id, existed });
    this.#emitListChanged({ householdId: householdId ?? null, reason: 'restored', id });
    return { id, restored: existed };
  }

  async markWatched(contentId, watched) {
    if (!this.#mark) throw new Error('markContentWatched is not configured');
    const result = await this.#mark.execute({ contentId, watched: !!watched });
    // Marks are household-wide progress: every household's lists may change.
    this.#emitListChanged({ householdId: null, reason: 'watched', id: contentId, watched: !!watched });
    return result;
  }

  // ── Internals ────────────────────────────────────────────────────────────

  async #records() {
    const all = await this.#progressMemory.listAllProgress();
    return all.map(({ namespaceId, progress }) => ({
      contentId: progress.contentId,
      namespaceId,
      playhead: progress.playhead,
      duration: progress.duration,
      percent: progress.duration ? undefined : progress.percent,
      lastPlayed: progress.lastPlayed,
      completedAt: progress.completedAt,
      lastCompletedAt: progress.lastCompletedAt,
      watchTime: progress.watchTime,
      spots: progress.spots,
      lastDevice: progress.lastDevice,
      listenedSec: progress.listenedSec,
      listenLegacy: progress.listenLegacy === true,
      completionRule: this.#completionRules?.ruleFor?.(namespaceId, progress.duration) ?? null,
    }));
  }

  /** The records, or what they last said when they cannot be read (`degraded`). */
  #recordsOrLast(budget) {
    return this.#orLast('progress', budget, async (last) => {
      const read = await this.#records();
      // Progress that was there and is gone is a store that could not be read.
      if (!read.length && last?.length) throw new Error('no progress records could be read');
      return read;
    });
  }

  /** Every item's saved place, by the rule a play goes by (householdMediaList.mjs `savedPlaces`); none, and `degraded`, when they cannot be read. */
  async #savedPlaces(budget) {
    let records = [];
    try {
      records = await this.#recordsOrLast(budget);
    } catch (error) {
      budget.degraded = true;
      this.#logger.warn?.('media.history.places_failed', { error: error.message });
    }
    return savedPlaces(records);
  }

  /** Every ledger row in the window, newest first; none when they cannot be read. */
  async #ledgerPlays(query) {
    try {
      return await this.#readLedger(query);
    } catch (error) {
      this.#logger.warn?.('media.household-list.ledger_read_failed', { error: error.message });
      return [];
    }
  }

  // No row limit: the date window bounds it. A limit cut the oldest rows off, and with
  // them what kind of play (an app's, a routine's) had left a film three weeks ago.
  async #readLedger(query) {
    return this.#playLedger ? this.#playLedger.plays({ ...query, limit: null, nowEpoch: this.#clock.now() }) : [];
  }

  /**
   * What the play ledger says of recent plays (45 days): the kind of each
   * item's newest play (kindOfPlay, with play_reading.app_screens for rows
   * written before contexts), and each series' momentum (distinct media plays
   * in the last 7 days). No ledger = empty maps. With carry on's
   * `budget`, a ledger that cannot be read keeps what it last said.
   */
  async #playReading(budget = null) {
    const query = { from: new Date(this.#clock.now() - CARRY_ON_LEDGER_DAYS * DAY_MS).toISOString() };
    const plays = budget && this.#lastGood.has('ledger')
      ? await this.#orLast('ledger', budget, () => this.#readLedger(query))
      : await this.#ledgerPlays(query);
    if (budget && plays.length) this.#lastGood.set('ledger', plays);
    const appScreens = this.appScreens();
    const newest = new Map();
    const newestAt = new Map();
    for (const row of plays) {
      if (!row?.contentId) continue;
      const at = Date.parse(row.startedAt) || 0;
      if (newest.has(row.contentId) && at <= newestAt.get(row.contentId)) continue;
      newest.set(row.contentId, row);
      newestAt.set(row.contentId, at);
    }
    const latestKind = new Map([...newest].map(([id, row]) => [id, kindOfPlay(row, { appScreens })]));
    const latestRow = newest;
    const nowMs = localEpoch(this.#nowTimestamp());
    const sets = new Map();
    for (const row of plays) {
      const at = localEpoch(row?.localTime);
      if (!row?.contentId || at === null || nowMs === null || nowMs - at > MOMENTUM_DAYS * DAY_MS) continue;
      if (kindOfPlay(row, { appScreens }) !== 'media') continue;
      const key = seriesKey({ contentId: row.contentId, type: row.kind ?? null, parentId: row.parentId ?? null, grandparentId: row.grandparentId ?? null });
      if (!sets.has(key)) sets.set(key, new Set());
      sets.get(key).add(row.contentId);
    }
    const momentum = new Map([...sets].map(([key, ids]) => [key, ids.size]));
    return { latestKind, latestRow, momentum, ledgerRows: plays.length };
  }

  /**
   * The household's carry-on rules (media config `continue_watching.rules`), read per call.
   * A policy that lists rules but none valid falls back to the built-ins: say so.
   */
  #continueRules() {
    let config = null;
    try { config = this.#playReadingConfig(); } catch { config = null; }
    const rules = readContinueRules(config);
    const given = config?.continue_watching?.rules;
    if (Array.isArray(given) && given.length && rules.every((rule) => BUILT_IN_CONTINUE_RULES.includes(rule))) {
      const data = { rules: given.length };
      if (typeof this.#logger.sampled === 'function') this.#logger.sampled('media.carry-on.policy_invalid', data, { maxPerMinute: 1, aggregate: true, aggregateOmit: ['rules'], level: 'warn' });
      else this.#logger.warn?.('media.carry-on.policy_invalid', data);
    }
    return rules;
  }

  /**
   * Each candidate judged by its newest ledger row (a next episode by the one it
   * follows; a Continue listening row is left to its own rules). One left out carries `continuePolicy`
   * ({count, reason, parent?}); one a rule counted as itself carries {count: 'continue', reason};
   * one no rule matched is unchanged.
   * @param {Array<{item: Object, at: string}>} candidates
   * @param {Map<string, Object>} [latestRow]
   */
  #judgeCandidates(candidates, latestRow = new Map()) {
    const rules = this.#continueRules();
    return candidates.map(({ item, at }) => {
      // A Continue listening row (a book, a talk) is judged by its own rules,
      // listened time first: a book heard in bed or from a list is still resumed.
      if (item.continueListening === true) return { item, at };
      const id = item.playContentId ?? (item.reason === 'next-episode' ? (item.after ?? item.contentId) : item.contentId);
      const verdict = continueVerdict(latestRow.get(id) ?? null, { rules, contentId: id });
      // A rule that matched and said continue travels with the item: it wins
      // over the kind of play in carryOnVerdict. No match leaves it unchanged.
      if (verdict.count === 'continue') {
        return verdict.reason === null ? { item, at } : { item: { ...item, continuePolicy: { count: 'continue', reason: verdict.reason } }, at };
      }
      return { item: { ...item, continuePolicy: { ...verdict, playedAt: latestRow.get(id)?.localTime ?? at, deviceId: latestRow.get(id)?.deviceId ?? null } }, at };
    });
  }

  /**
   * One entry per household list whose queued plays were left out for it: the
   * list offered in their place, as of its newest such play. A list removed from
   * carry on after that play stays hidden.
   */
  #parentEntries(judged, removed) {
    const byList = new Map();
    for (const { item } of judged) {
      const policy = item.continuePolicy;
      if (policy?.count !== 'parent') continue;
      const prev = byList.get(policy.parent.id);
      if (prev && compareTimestamps(prev.lastPlayed, policy.playedAt) >= 0) continue;
      byList.set(policy.parent.id, {
        contentId: policy.parent.id,
        reason: 'resume-parent',
        lastPlayed: policy.playedAt,
        playedOn: policy.deviceId ? { deviceId: policy.deviceId } : null,
        from: { kind: policy.parent.kind, contentId: item.contentId },
        fromName: policy.parent.name,
      });
    }
    return [...byList.values()].filter((entry) => !isHiddenByRemoval(removed, entry.contentId, entry.lastPlayed));
  }

  /**
   * (row, lastDevice) => the row with `device` / `deviceState` (domain/continuePlace.mjs), read once
   * per answer. No places source, or a failed read, leaves every row as it was.
   */
  async #placer({ householdId, deviceId = null, live = null } = {}) {
    if (!this.#screenPlaces) return (row) => row;
    let places;
    try {
      places = (await this.#screenPlaces(householdId)) || {};
    } catch (error) {
      this.#logger.warn?.('media.continue.places_failed', { error: error.message });
      return (row) => row;
    }
    const askingIds = await this.#screenIdsOf(deviceId, householdId);
    return (row, lastDevice) => withPlace(row, { lastDevice, places, askingIds, live });
  }

  /** The asking screen's id plus every duplicate merged into it; [] when none asked. */
  async #screenIdsOf(deviceId, householdId) {
    if (!deviceId) return [];
    try {
      const ids = await this.#screenAliases(deviceId, householdId);
      return Array.isArray(ids) && ids.length ? ids : [deviceId];
    } catch (error) {
      this.#logger.warn?.('media.carry-on.screen_aliases_failed', { deviceId, error: error.message });
      return [deviceId];
    }
  }

  async #readNowPlaying() {
    if (!this.#nowPlaying?.list) return { known: false, list: [] };
    try {
      return { known: true, list: (await this.#nowPlaying.list()) || [] };
    } catch (error) {
      this.#logger.warn?.('media.household-list.now_playing_failed', { error: error.message });
      return { known: false, list: [] };
    }
  }

  async #nextEpisodes(records, removed, nowPlaying, room, budget) {
    const byId = new Map();
    for (const record of records) {
      const prev = byId.get(record.contentId);
      if (!prev || compareTimestamps(record.lastPlayed, prev.lastPlayed) > 0) byId.set(record.contentId, record);
    }
    const playing = new Set((nowPlaying || []).map((np) => np.contentId));
    // Looked up together, not one after another: on a cold start each is a request.
    const now = this.#nowTimestamp();
    const hasRow = (entry) => carryOnVerdict(entry, { kind: null, now }).keep;
    const finished = finishedEpisodeCandidates(records, {
      removed, limit: NEXT_EPISODE_LOOKUPS, shows: hasRow,
    });
    const displays = await Promise.all(finished.map((candidate) => this.#describe(candidate.contentId, budget)));
    const shows = new Map();
    finished.forEach((candidate, i) => {
      const current = displays[i];
      if (!current || current.type !== 'episode' || !current.parentId) return;
      const show = current.grandparentId || current.parentId;
      if (!shows.has(show)) shows.set(show, { candidate, current });
    });
    const waiting = [...shows.values()];
    const out = [];
    while (waiting.length && out.length < room) {
      const offers = await Promise.all(waiting.splice(0, room - out.length)
        .map(({ candidate, current }) => this.#nextEpisodeOffer(candidate, current, { byId, removed, shows: hasRow, playing, budget })));
      out.push(...offers.filter(Boolean));
    }
    return out;
  }

  /** The episode after a finished one as a carry-on entry, or null when there is none to offer. */
  async #nextEpisodeOffer(candidate, current, { byId, removed, shows, playing, budget }) {
    const next = await this.#upToDate(candidate.contentId, budget, Boolean,
      (how) => this.#findNextEpisode(candidate.contentId, current, budget, how));
    if (!next?.id || playing.has(next.id)) return null;
    const nextRecord = byId.get(next.id);
    // Finished, or carry on has its own row for it: no offer. A place too old for a row does not count.
    if (nextRecord && (isSpotFinished(nextRecord) || hasCarryOnRow(nextRecord, { removed, shows }))) return null;
    if (nextRecord && isHiddenByRemoval(removed, next.id, nextRecord.lastPlayed)) return null;
    if (!nextRecord && removed?.[next.id]) return null;
    const display = (await this.#describe(next.id, budget, { decoration: true })) || this.#displayOf(next);
    return {
      contentId: next.id,
      reason: 'next-episode',
      after: candidate.contentId,
      afterPlayedAt: candidate.lastPlayed ?? null,
      namespaceId: null,
      lastPlayed: null,
      playhead: 0,
      duration: 0,
      percent: 0,
      finished: false,
      completedAt: null,
      // Where the one before it was watched, as the row says when (`afterPlayedAt`).
      playedOn: playedOnOf(candidate.lastDevice ?? budget.ledger?.get(candidate.contentId)?.deviceId),
      spots: [],
      // It starts at its beginning (the page sends that); a place it once had is only the second choice.
      earlierSpots: earlierSpotsOf(nextRecord, { removed }),
      ...display,
    };
  }

  async #findNextEpisode(contentId, current, budget, how) {
    const childrenOf = async (id) => (await this.#childrenOf(this.#episodes, qualifyId(localIdOf(id), contentId), budget, {
      ...how, resolveAs: contentId, failed: 'media.household-list.next_episode_failed',
    })) ?? [];
    const season = await childrenOf(current.parentId);
    const index = season.findIndex((item) => item?.id === contentId);
    if (index >= 0 && index + 1 < season.length) return season[index + 1];
    if (index < 0 || !current.grandparentId) return null;
    // Season finished — first episode of the next season.
    const seasons = await childrenOf(current.grandparentId);
    const seasonIndex = seasons.findIndex((s) => localIdOf(s?.id) === String(current.parentId));
    const nextSeason = seasonIndex >= 0 ? seasons[seasonIndex + 1] : null;
    return nextSeason?.id ? (await childrenOf(nextSeason.id))[0] || null : null;
  }

  async #withDisplay(entries, budget) {
    return Promise.all(entries.map(async (entry) => ({
      ...entry,
      ...((await this.#describe(entry.contentId, budget)) || this.#displayOf(null)),
    })));
  }

  /**
   * A Continue row with the terms, relations and art of the part it plays (its place in
   * the book from the row when the part has none of its own). Never fails the row.
   */
  #withMedia(out, row) {
    if (!this.#mediaDescriber) return out;
    const media = this.#displayMedia.get(this.#rowDisplay.get(row));
    if (!media) return out;
    try {
      const context = Number.isInteger(row.partIndex) ? { index: row.partIndex, count: row.partCount ?? null } : null;
      // A part numbered by its source but not counted takes the book's part count.
      const counted = media.metadata.itemCount == null && Number.isInteger(row.partCount)
        ? { ...media, metadata: { ...media.metadata, itemCount: row.partCount } }
        : media;
      return { ...out, ...this.#mediaDescriber.describe(counted, { context }) };
    } catch (error) {
      this.#logger.warn?.('media.continue.describe_failed', { contentId: row.contentId, error: error.message });
      return out;
    }
  }

  #displayOf(item) {
    const display = this.#displayFields(item);
    if (item) this.#displayMedia.set(display, mediaFactsOf(item));
    return display;
  }

  #displayFields(item) {
    const meta = item?.metadata || {};
    return {
      title: item?.title ?? null,
      thumbnail: item?.thumbnail ?? item?.imageUrl ?? item?.image ?? null,
      art: item ? artOf(item) : null,
      type: meta.type ?? item?.type ?? null,
      parentTitle: meta.parentTitle ?? item?.parentTitle ?? null,
      grandparentTitle: meta.grandparentTitle ?? item?.grandparentTitle ?? null,
      parentId: meta.parentId ?? null,
      grandparentId: meta.grandparentId ?? null,
      itemIndex: meta.itemIndex ?? null,
      // The season's own number ("Season 2" may be titled anything): lets a
      // collection row say "Continue S2E7" (FIND.8b/AC2).
      parentIndex: meta.parentIndex ?? null,
      // The library the item comes from: its kind (books / talks / music) decides
      // whether it is Continue listening's (play_on_demand.library_kinds).
      librarySectionID: meta.librarySectionID ?? null,
      librarySectionTitle: meta.librarySectionTitle ?? null,
      // A kind the item declares itself (a source with no library; media kinds' mediaKind, or the older libraryKind). Wins over the
      // library's; only a string is kept.
      libraryKind: typeof meta.mediaKind === 'string' ? meta.mediaKind
        : (typeof meta.libraryKind === 'string' ? meta.libraryKind : null),
    };
  }

  /**
   * Screens that belong to an app (deviceId → 'fitness' | 'piano' | 'school'),
   * read per call so a config reload applies. For kindOfPlay / groupSittings on
   * ledger rows written before play contexts existed. Never throws; {} if unset.
   * @returns {Object<string,string>}
   */
  appScreens() {
    let config = null;
    try { config = this.#playReadingConfig(); } catch { config = null; }
    return readPlayReadingConfig(config).appScreens;
  }

  #kinds() {
    let config = null;
    try { config = this.#libraryKinds(); } catch { config = null; }
    return libraryKindMap(config);
  }

  #kindOf(display, kinds) {
    // A display with no declared kind (most sources): the library decides.
    return libraryKindOf({ metadata: {
      libraryKind: display?.libraryKind ?? null,
      librarySectionID: display?.librarySectionID ?? null,
      librarySectionTitle: display?.librarySectionTitle ?? null,
    } }, kinds);
  }

  /** `strict`: a read that fails throws, instead of reading as no decisions. */
  async #loadDecisions(householdId, { strict = false } = {}) {
    if (typeof this.#listsStore.loadContinueDecisions !== 'function') return {};
    try {
      return { ...((await this.#listsStore.loadContinueDecisions(householdId)) || {}) };
    } catch (error) {
      this.#logger.warn?.('media.continue.decisions_read_failed', { error: error.message });
      if (strict) throw error;
      return {};
    }
  }

  /**
   * Every Continue listening row (qualified and undecided legacy), newest first.
   * Reads progress fresh each call, so a finish or a hide shows at once.
   */
  async #continueRows(records, removed, decisions, budget, latestKind = new Map()) {
    let config = null;
    try { config = this.#continueConfig(); } catch { config = null; }
    const settings = continueSettings(config);
    const kinds = this.#kinds();
    let textExtra = 0;
    // Each candidate's text kind, read once (scripture / talk / poem, else null).
    const candidates = continueCandidates(records, {
      removed, nowEpoch: this.#clock.now(), unplayedDays: settings.unplayedDays,
    }).map((record) => ({ record, textKind: continueTextKindOf(record.contentId) }))
      .filter(({ textKind }, i) => i < CONTINUE_SCAN || (textKind && (textExtra += 1) <= TEXT_CONTINUE_SCAN));
    const displays = await Promise.all(candidates.map(({ record }) => this.#describe(record.contentId, budget)));
    const seen = new Set();
    const rows = [];
    // Every progress id folded into a text collection's row (carry on leaves them out).
    const foldedTextIds = new Set();
    // Every record's text key, worked out once and only when a text row needs it.
    let textKeys = null;
    for (let i = 0; i < candidates.length; i++) {
      const { record: current, textKind: candidateTextKind } = candidates[i];
      const display = displays[i];
      if (!display) continue;
      const kind = this.#kindOf(display, kinds);
      // A text item's row is its book, conference or poem collection; one whose
      // collection is not found (no text source, a chapter not in the index) is
      // judged as any other item.
      const textParent = candidateTextKind ? await this.#textContainerOf(current.contentId, budget) : null;
      const textKind = textParent ? candidateTextKind : null;
      if (!isLongFormAudio({ type: display.type, duration: current.duration, textKind }, kind)) continue;
      const parentId = textParent
        || (!textKind && collapsesIntoParent(kind) ? qualifyId(display.parentId, current.contentId) : null);
      const groupId = parentId || current.contentId;
      // The newest unfinished part speaks for its book; older ones are folded in.
      if (seen.has(groupId)) continue;
      seen.add(groupId);
      const holdsCurrent = (list) => Boolean(list?.some((p) => (textParent
        ? textProgressKey(p.id) === textProgressKey(current.contentId) : p.id === current.contentId)));
      const parts = parentId
        ? await this.#upToDate(current.contentId, budget, holdsCurrent, (how) => this.#partsOf(parentId, budget, how)) : null;
      const parent = parentId ? await this.#describe(parentId, budget, { decoration: true }) : null;
      // Text parts match progress by key: a chapter heard in any text version or
      // recording, a talk under its short or long id, is the same part.
      const keyOf = textParent ? textProgressKey : null;
      const match = keyOf || ((id) => id);
      const keys = new Set([groupId, current.contentId, ...(parts || []).map((p) => p.id)].map(match));
      const part = textParent && Array.isArray(parts) ? parts.find((p) => match(p.id) === match(current.contentId)) : null;
      if (keyOf && !textKeys) textKeys = records.map((r) => keyOf(r.contentId));
      const groupRecords = records.filter((r, n) => keys.has(keyOf ? textKeys[n] : r.contentId));
      const judged = judgeContinueGroup({
        groupId,
        current,
        // A scripture chapter's part line is "Chapter 32" (the book is the title); the
        // Doctrine and Covenants is numbered in sections ("Section 4").
        display: textKind === 'scripture' && part?.chapter != null
          ? { ...display, title: `${groupId.startsWith('text:scripture/dc/') ? 'Section' : 'Chapter'} ${part.chapter}` }
          : display,
        parent,
        parts,
        groupRecords,
        removed,
        decisions,
        minListenedSec: settings.minListenedMin * 60,
        kind,
        textKind,
        keyOf,
        // The kind of the current part's newest play: an app's or a test's takes
        // the book out, for the phone's Continue and the web's carry on alike.
        playKind: latestKind.get(current.contentId) ?? null,
      });
      if (judged.row) {
        // The row's `kind` stays the older audio family (books / talks / music) on the wire;
        // the item's own kind and words are its `terms`.
        if (judged.row.kind) judged.row.kind = audioFamilyOf(judged.row.kind);
        this.#rowDevice.set(judged.row, current.lastDevice ?? null);
        this.#rowDisplay.set(judged.row, display);
        rows.push(judged.row);
        if (textKind) for (const r of groupRecords) foldedTextIds.add(r.contentId);
      }
    }
    return { rows, minListenedMin: settings.minListenedMin, foldedTextIds };
  }

  /** A book's parts in order ({id, title, duration s}), cached like display fields. */
  async #partsOf(bookId, budget, how) {
    return this.#childrenOf(this.#parts, bookId, budget, {
      ...how,
      failed: 'media.continue.parts_failed',
      read: (items) => items
        .filter((item) => item?.id)
        .map((item) => ({
          id: String(item.id),
          title: item.title ?? null,
          // A text collection's rows give their length as durationSec.
          duration: Number(item.duration ?? item.metadata?.duration ?? item.durationSec) || 0,
          ...(item.chapter != null ? { chapter: item.chapter } : {}),
        })),
    });
  }

  /**
   * An answer from remembered lists. When they are old and do not hold what was looked for,
   * something may have been added since: they are read again first for an item played lately,
   * and otherwise the answer is `degraded` (they are being read behind it).
   */
  async #upToDate(contentId, budget, found, answerFrom) {
    const seen = { old: false };
    const answer = await answerFrom({ seen });
    if (!seen.old || found(answer)) return answer;
    if (budget.playedLately?.has(contentId)) return answerFrom({ fresh: true });
    budget.degraded = true;
    return answer;
  }

  /**
   * What a container holds, in order, kept as long as display fields. When it cannot be read,
   * the last answer known (else null) and `degraded`; after a failure not asked again for a
   * moment. Carry on takes the last answer known at once (`seen.old`) and has it read again
   * behind, unless it asks for a `fresh` one.
   */
  async #childrenOf(store, id, budget, { resolveAs = id, failed, read = (items) => items, seen = {}, fresh = !budget.lastKnownFirst }) {
    const cached = store.known.get(id);
    if (cached && !(fresh && cached.reading) && this.#clock.now() - cached.at < (cached.ttl ?? this.#describeTtlMs)) {
      if (cached.failed || (fresh && cached.old)) budget.degraded = true;
      if (cached.old) seen.old = true;
      return cached.value;
    }
    const lastKnown = cached?.value ?? null;
    const resolution = this.#catalog?.resolveSource?.(resolveAs.split(':')[0], resolveAs);
    if (!resolution || typeof this.#catalog.getList !== 'function') return null;
    const fail = (error) => {
      this.#logger.warn?.(failed, { contentId: id, error: error.message });
      remember(store.known, id, { at: this.#clock.now(), ttl: PARTS_FAILED_TTL_MS, value: lastKnown, failed: lastKnown === null, old: true }, this.#rememberedMax);
    };
    const load = () => this.#shared(store.running, id, async () => {
      const value = read(listItemsOf(await this.forHousehold(() => this.#catalog.getList(resolution, localIdOf(id)))));
      remember(store.known, id, { at: this.#clock.now(), value }, this.#rememberedMax);
      return value;
    });
    const loadBehind = async () => {
      // Taken as fresh while it is read again, so that is done once.
      store.known.set(id, { value: lastKnown, at: this.#clock.now(), ttl: PARTS_FAILED_TTL_MS, old: true, reading: true });
      const lane = this.#laneOf(id, { behind: true });
      await this.#acquire(lane);
      try { await this.#withTimeout(load(), null); } catch (error) { fail(error); } finally { this.#release(lane); }
    };
    if (!fresh && lastKnown) {
      seen.old = true;
      void loadBehind();
      return lastKnown;
    }
    const lane = this.#laneOf(id);
    if (!(await this.#acquire(lane, budget.deadlineAt))) {
      budget.degraded = true;
      return lastKnown;
    }
    try {
      return await this.#withTimeout(load(), budget);
    } catch (error) {
      budget.degraded = true;
      fail(error);
      return lastKnown;
    } finally {
      this.#release(lane);
    }
  }

  /** The text: collection (book, conference, poem collection) of a text item, or null. */
  async #textContainerOf(contentId, budget) {
    let source = null;
    try { source = this.#textCollections(); } catch { source = null; }
    if (typeof source?.containerOf !== 'function') return null;
    if (this.#expired(budget)) { budget.degraded = true; return null; }
    try {
      return (await this.#withTimeout(this.forHousehold(() => source.containerOf(contentId)), budget)) || null;
    } catch (error) {
      if (budget) budget.degraded = true;
      this.#logger.warn?.('media.continue.text_container_failed', { contentId, error: error.message });
      return null;
    }
  }

  /** A Continue listening row as a carry-on entry (the web's Continue). */
  #asCarryOnEntry(row) {
    const percent = row.duration > 0 ? Math.round((row.playhead / row.duration) * 100) : 0;
    return {
      ...row,
      reason: 'unfinished',
      // Judged by Continue listening's rules, not carry on's (carryOnRules.mjs).
      continueListening: true,
      namespaceId: null,
      percent,
      finished: false,
      completedAt: null,
      playedOn: null,
      spots: [],
      parentTitle: row.partTitle ?? null,
      grandparentTitle: row.byline ?? null,
      parentId: null,
      grandparentId: null,
    };
  }

  #expired(budget) {
    return Boolean(budget) && this.#clock.now() >= budget.deadlineAt;
  }

  #isOutside(contentId) {
    return this.#outsideSources.has(String(contentId).split(':')[0]);
  }

  #laneOf(contentId, { behind = false } = {}) {
    if (this.#isOutside(contentId)) return behind ? this.#lanes.outsideBehind : this.#lanes.outside;
    return behind ? this.#lanes.houseBehind : this.#lanes.house;
  }

  /** A place in a lane; false when none came free by `until`: the wait counts against the caller's deadline. */
  async #acquire(lane, until = Infinity) {
    const wait = until - this.#clock.now();
    if (wait <= 0) return false;
    if (lane.active < lane.size) { lane.active += 1; return true; }
    const waiter = {};
    const turn = new Promise((resolve) => { waiter.start = resolve; });
    lane.waiters.push(waiter);
    if (wait === Infinity || !this.#runtime?.withDeadline) { await turn; return true; }
    try {
      await this.#runtime.withDeadline(turn, wait, 'no lookup place in time');
      return true;
    } catch {
      const place = lane.waiters.indexOf(waiter);
      if (place >= 0) lane.waiters.splice(place, 1);
      // Its turn came at the very moment it gave up: pass it on.
      else this.#release(lane);
      return false;
    }
  }

  #release(lane) {
    const next = lane.waiters.shift();
    if (next) next.start();
    else lane.active -= 1;
  }

  /** One read at a time per id: whoever asks while it runs shares it, until it is taken for lost. */
  #shared(running, id, read) {
    const under = running.get(id);
    if (under && this.#clock.now() - under.at < LOOKUP_ABANDONED_MS) return under.answer;
    const entry = { at: this.#clock.now(), answer: read() };
    running.set(id, entry);
    const done = () => { if (running.get(id) === entry) running.delete(id); };
    entry.answer.then(done, done);
    return entry.answer;
  }

  /** Ask the catalog for an item. An answer that comes after everyone stopped waiting is kept for the next. */
  #lookUp(contentId) {
    return this.#shared(this.#lookups, contentId, async () => {
      const resolution = this.#catalog?.resolveSource?.(contentId.split(':')[0], contentId);
      const item = resolution ? await this.forHousehold(() => this.#catalog.getItem(resolution, contentId, { contents: false })) : null;
      const value = item ? this.#displayOf(item) : null;
      remember(this.#describeCache, contentId, {
        at: this.#clock.now(), ttl: value ? this.#describeTtlMs : NOT_FOUND_TTL_MS, value, facts: item ? this.#callerContent.factsOf(item) : null,
      }, this.#rememberedMax);
      return value;
    });
  }

  /**
   * An item's display fields. With no time or no answer, the last ones known (else null).
   * Carry on (`lastKnownFirst`) takes the last ones known at once and has them asked for
   * again behind the answer. An item never described is waited for up to the request's
   * deadline when it was played lately or its answer decides a row; for `decoration` only
   * briefly, and an outside one never long. Until it answers, what the ledger wrote down
   * of its play is used.
   */
  async #describe(contentId, budget, { decoration = false } = {}) {
    const cached = this.#describeCache.get(contentId);
    if (cached && this.#clock.now() - cached.at < cached.ttl) return cached.value;
    const lastKnown = cached?.value ?? null;
    if (budget?.lastKnownFirst) {
      const lately = budget.playedLately.has(contentId);
      // "No such item" is not trusted for what was just played: it may be new.
      if (cached && (lastKnown || !lately)) { this.#askBehind(contentId); return lastKnown; }
      const written = this.#displayFromLedger(budget.ledger?.get(contentId), contentId);
      if (!this.#failedLately(contentId)) {
        const outside = this.#isOutside(contentId);
        const waits = lately || (!outside && !decoration && leavesRowOpen(written));
        const until = Math.min(waits ? budget.deadlineAt : budget.decorationDeadlineAt, outside ? budget.outsideDeadlineAt : Infinity);
        const found = await this.#askNow(contentId, { deadlineAt: until });
        if (found.ok) return found.value;
        this.#askBehind(contentId);
        // It had its full wait: the next answers do not wait for it again for a while.
        if (waits) remember(this.#failedAt, contentId, this.#clock.now(), this.#rememberedMax);
      }
      budget.degraded = true;
      if (!written?.title) budget.unanswered.add(contentId);
      return written;
    }
    const found = await this.#askNow(contentId, budget);
    if (found.ok) return found.value;
    // Not cached: a timeout or an unreachable server says nothing about the item.
    if (budget) budget.degraded = true;
    if (found.error) this.#describeFailed(contentId, found.error);
    return lastKnown;
  }

  async #askNow(contentId, budget) {
    const lane = this.#laneOf(contentId);
    if (!(await this.#acquire(lane, budget?.deadlineAt))) return { ok: false };
    try {
      // Someone else's lookup may have answered while this one waited for its place.
      const cached = this.#describeCache.get(contentId);
      if (cached && this.#clock.now() - cached.at < cached.ttl) return { ok: true, value: cached.value };
      return { ok: true, value: await this.#withTimeout(this.#lookUp(contentId), budget) };
    } catch (error) {
      return { ok: false, error };
    } finally {
      this.#release(lane);
    }
  }

  /** Ask for an item's fields with nobody waiting, once at a time, and not right after a failure. */
  #askBehind(contentId) {
    if (this.#asking.has(contentId) || this.#failedLately(contentId)) return;
    this.#asking.add(contentId);
    void (async () => {
      const lane = this.#laneOf(contentId, { behind: true });
      await this.#acquire(lane);
      try {
        const lookup = this.#lookUp(contentId);
        const ms = this.#isOutside(contentId) ? LOOKUP_ABANDONED_MS : this.#describeTimeoutMs;
        await (this.#runtime?.withDeadline ? this.#runtime.withDeadline(lookup, ms, 'catalog lookup timeout') : lookup);
        this.#failedAt.delete(contentId);
      } catch (error) {
        remember(this.#failedAt, contentId, this.#clock.now(), this.#rememberedMax);
        this.#describeFailed(contentId, error);
      } finally {
        this.#release(lane);
        this.#asking.delete(contentId);
      }
    })();
  }

  #failedLately(contentId) {
    const at = this.#failedAt.get(contentId);
    return at !== undefined && this.#clock.now() - at < FAILED_LOOKUP_REST_MS;
  }

  /** What a ledger row wrote down of its item, as display fields, in its parent's library when that is known; null without a row. */
  #displayFromLedger(row, contentId) {
    if (!row) return null;
    const bare = (id) => (id ? localIdOf(id) : null);
    const { librarySectionID, librarySectionTitle, libraryKind } = this.#describeCache.get(qualifyId(row.parentId, contentId))?.value ?? {};
    return this.#displayFields({ title: row.title, metadata: {
      type: row.kind, parentId: bare(row.parentId), grandparentId: bare(row.grandparentId), librarySectionID, librarySectionTitle, libraryKind,
    } });
  }

  #describeFailed(contentId, error) {
    const data = { contentId, error: error.message };
    if (typeof this.#logger.sampled === 'function') {
      this.#logger.sampled('media.household-list.describe_failed', data, { maxPerMinute: 10, aggregate: true });
    } else {
      this.#logger.warn?.('media.household-list.describe_failed', data);
    }
  }

  #withTimeout(promise, budget) {
    const remaining = budget ? budget.deadlineAt - this.#clock.now() : Infinity;
    if (remaining <= 0) return Promise.reject(new Error('request deadline passed'));
    if (!this.#runtime?.withDeadline) return Promise.resolve(promise);
    return this.#runtime.withDeadline(
      Promise.resolve(promise),
      Math.min(this.#describeTimeoutMs, remaining),
      'catalog lookup timeout',
    );
  }
}

export default HouseholdMediaMemoryService;
