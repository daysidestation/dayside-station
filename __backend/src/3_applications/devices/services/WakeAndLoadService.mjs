/**
 * WakeAndLoadService — orchestrates the full device wake + content load workflow.
 *
 * Replaces inline orchestration from the device router. Emits WebSocket progress
 * events at each step so the phone UI can show real-time feedback.
 *
 * Steps: power_on -> verify_display -> set_volume -> prepare_content -> load_content
 *
 * Progress events for a screen carry a `dispatchId` correlator
 * (per technical spec §9.9). Callers may pass their own via the `dispatchId`
 * option on `execute`/`run`; otherwise a UUID is generated and used for every
 * event belonging to that run plus the final result.
 *
 * Adopt mode (spec §4.7): when invoked with `adoptSnapshot`, the service runs
 * the normal wake steps (power → verify → volume → prepare) but skips
 * transcode prewarm and replaces the final `load` step with an
 * `adopt-snapshot` command dispatched through SessionControlService. Requires
 * `sessionControlService` injection.
 *
 * Wire topics, command envelopes, acknowledgement correlation and delivery
 * belong to the injected `screenGateway` (IDeviceTransportGateway); this
 * service holds only the workflow policy.
 *
 * @module applications/devices/services
 */

import { isMoveId } from '#shared-contracts/media/move.mjs';
import { normalizeCastIntent } from '#shared-contracts/media/castIntent.mjs';
import { hubPlayableContentId } from '#shared-contracts/media/hubSpeaker.mjs';
import { decodeItemAction } from '#shared-contracts/media/item-action.mjs';
import { displayParams, formatDisplayRange, isLoadContentQueueOp } from '#shared-contracts/media/commands.mjs';
import { hasOpenDocument } from '#shared-contracts/media/reading.mjs';
import { commandAllowed } from '#shared-contracts/media/capabilities.mjs';
import { loadOnBrowserScreen } from './browserScreenLoad.mjs';
import { GAME_ACK_TIMEOUT_MS, GameLoads, OUTCOME_TIMEOUT_MS, showsGame } from './GameLoads.mjs';
import { SecondTry } from './SecondTry.mjs';
import { observeScreen, UNWATCHED } from './observeScreen.mjs';
import { isBrowserScreen, isDisplayQuery, loadIntent, isBriefQuery, isPausedQuery, resolveCastEndOfQueue, itemActionParams } from './wakeAndLoadQuery.mjs';

import { resolveContentId } from '../ports/contentControlQuery.mjs';

// Note: 'playback' is an optional trailing step emitted only by the playback
// watchdog (after load). Not in the sequential flow; frontend consumers may
// treat it as an out-of-band event.


// Show briefly to a cold screen: how long to wait for it to subscribe.
const BRIEF_SUBSCRIBE_TIMEOUT_MS = 30_000;
const BRIEF_SUBSCRIBE_POLL_MS = 500;

/** How long a loaded move is remembered, so a retry of it is recognised. */
const RECENT_MOVE_MS = 2 * 60_000;
// How long after a move's first load a hub speaker's report of another track
// counts as "it never landed": the hub answers before it plays, and paging a
// speaker in takes 12-60 s, during which it reports its fallback refs or the
// track it was on. Reports from before this are not evidence.
const MOVE_RETRY_SETTLE_MS = 8000;

const STEPS = ['power', 'verify', 'volume', 'prepare', 'prewarm', 'load', 'playback'];
// Origin of a dispatch no caller named (HA buttons, schedules, triggers).
const AUTOMATION_ORIGIN = Object.freeze({ kind: 'routine', name: 'Automation' });
const VOLUME_TIMEOUT_MS = 3000;
// A television that was just turned on shows a picture some seconds before it takes a volume.
const VOLUME_RETRY_MS = 2000;
const VOLUME_RETRIES = 20;
const URL_RECEIVER_ACK_TIMEOUT_MS = 15_000;
const ACK_TIMEOUT_MS = 4000;
// Prewarm is best-effort and resolves the queue through Plex, which serializes
// requests: under load it can take minutes (2026-10-03: 12 min). It must never
// hold the load hostage — past this deadline the dispatch proceeds unprewarmed.
const DEFAULT_PREWARM_DEADLINE_MS = 10_000;
// Matches that prove THIS dispatch's content without a command ack: a page
// loaded from a URL may never ack, but it reports what it plays.
const CONTENT_PROVEN = new Set(['item-action', 'candidate', 'queue-overlap']);

/** How long after a load its screen is given to report what it plays. */
const REPORTED_MS = 5000;

export class WakeAndLoadService {
  #deviceService;
  #readinessPolicy;
  #screenGateway;
  #prewarmService;
  #sessionControlService;
  #secondTry;
  #deviceScreens;
  #sendScreens;
  #commandHandlerLivenessService;
  #deviceLivenessService;
  #logger;
  #clock;
  #createDispatchId;
  #scheduler;
  #prewarmDeadlineMs;
  #hubSpeakerLoad;
  #screenNowPlaying;
  #gameLoads;
  #volumeRetries = new Map(); // deviceId -> dispatchId of the load whose level is still to be set

  /**
   * @param {Object} deps
   * @param {Object} deps.deviceService - DeviceService for device lookup
   * @param {Object} deps.readinessPolicy - DisplayReadinessPolicy instance
   * @param {Object} [deps.screenGateway] - IDeviceTransportGateway: screen commands,
   *   acknowledgements, progress events and device-state observation (optional;
   *   without it there is no WS-first delivery and no progress)
   * @param {import('./SendScreens.mjs').SendScreens} [deps.sendScreens] - which screen of a device a send means
   * @param {Object} [deps.prewarmService] - TranscodePrewarmService (optional)
   * @param {Object} [deps.sessionControlService] - ISessionControl for adopt-snapshot (optional)
   * @param {Object} [deps.commandHandlerLivenessService] - CommandHandlerLivenessService for WS-first liveness gate (optional)
   * @param {number} [deps.prewarmDeadlineMs=10000] - Bound on the best-effort prewarm step; past it the load proceeds unprewarmed
   * @param {Object} [deps.hubSpeakerLoad] - HubSpeakerLoad: loads for playback-hub speakers go to the hub's play command
   * @param {(deviceId: string) => string[]} [deps.screenNowPlaying] - Content ids the play ledger holds as
   *   playing on the screen now; read once before a playback timeout is declared
   * @param {(contentId: string) => boolean} [deps.isPagedDocument] - Whether the id belongs to a source of paged
   *   documents. Answered from the id alone, with no read of the source
   * @param {import('./GameLoads.mjs').GamePort} [deps.games] - Sending games: what one is, whose it is and the grant for it
   * @param {Object} [deps.logger]
   */
  /** @type {Map<string, Promise<Object>>} In-flight wake-and-load per device */
  #inflight = new Map();
  #inflightPlay = new Map();
  #ambientGeneration = new Map();
  #inflightAmbient = new Set();
  /** deviceId -> the ticket of the newest load requested for it (newest wins) */
  #latestRequest = new Map();
  #dispatchCorrelation = new Map();
  /** `deviceId|moveId` -> { at, result } of a move that already loaded: a phone's retry of it must not load twice */
  #recentMoves = new Map();
  #contentRequiresCamera;
  #isPagedDocument;

  constructor(deps) {
    if (!deps.clock?.now || typeof deps.createDispatchId !== 'function'
      || !deps.scheduler?.wait || !deps.scheduler?.after || !deps.scheduler?.withDeadline) {
      throw new Error('WakeAndLoadService requires clock, createDispatchId, and scheduler');
    }
    if(typeof deps.contentRequiresCamera!=='function')throw new Error('WakeAndLoadService requires installed contentRequiresCamera policy');
    this.#contentRequiresCamera=deps.contentRequiresCamera;
    this.#isPagedDocument = typeof deps.isPagedDocument === 'function' ? deps.isPagedDocument : () => false;
    this.#deviceService = deps.deviceService;
    this.#readinessPolicy = deps.readinessPolicy;
    this.#screenGateway = deps.screenGateway || null;
    this.#prewarmService = deps.prewarmService || null;
    this.#sessionControlService = deps.sessionControlService || null;
    this.#deviceScreens = deps.deviceScreens ?? null;
    this.#sendScreens = deps.sendScreens ?? null;
    this.#commandHandlerLivenessService = deps.commandHandlerLivenessService || null;
    this.#hubSpeakerLoad = deps.hubSpeakerLoad || null;
    this.#deviceLivenessService = deps.deviceLivenessService || null;
    this.#screenNowPlaying = typeof deps.screenNowPlaying === 'function' ? deps.screenNowPlaying : null;
    this.#logger = deps.logger || console;
    this.#clock = deps.clock;
    this.#createDispatchId = deps.createDispatchId;
    this.#scheduler = deps.scheduler;
    this.#prewarmDeadlineMs = Number.isFinite(deps.prewarmDeadlineMs) && deps.prewarmDeadlineMs > 0
      ? deps.prewarmDeadlineMs : DEFAULT_PREWARM_DEADLINE_MS;
    this.#secondTry = new SecondTry({
      scheduler: deps.scheduler, logger: this.#logger, liveness: this.#deviceLivenessService,
      // ({title, message, data, haNotifyService}) => Promise — a push through
      // NotificationService (the Android app, else HA), wired at composition.
      sendPush: deps.sendPush ?? null,
      deviceOf: (id) => this.#deviceService.get(id), emitProgress: this.#emitProgress.bind(this),
      underway: (id) => this.#inflight.get(id), load: (...send) => this.execute(...send),
    });
    this.#gameLoads = new GameLoads({
      games: deps.games ?? null, liveness: this.#commandHandlerLivenessService, newSendId: deps.createDispatchId, scheduler: deps.scheduler, logger: this.#logger,
      pageOf: (id) => this.#deviceScreens?.pageOf(this.#deviceScreens.placeOf(id)) ?? id,
    });
    if (!this.#commandHandlerLivenessService) {
      this.#logger.warn?.('wake-and-load.no-liveness-service', {
        note: 'WS-first warm-switch will fall back to subscriber-count gate only',
      });
    }
  }

  /**
   * Execute the full wake-and-load workflow.
   * Deduplicates concurrent calls for the same device — a second call while
   * the first is in-flight returns the first call's result.
   *
   * @param {string} deviceId - Target device
   * @param {Object} [query] - Query params for content loading (e.g., { open: 'videocall/id' })
   * @param {Object} [options]
   * @param {string} [options.dispatchId] - Correlator surfaced on every wake-progress event.
   *   If omitted, a UUID is generated and shared across all events for this run.
   * @param {() => Promise<boolean>} [options.authorizeDispatch] - Fresh permission before each device write.
   * @param {boolean} [options.keepVolume] - Leave the device's volume where it is: no default level is set.
   * @param {Object} [options.adoptSnapshot] - If present, run the wake steps but replace
   *   the final `load` step with an `adopt-snapshot` command dispatched via
   *   SessionControlService (Hand Off / §4.7). Skips transcode prewarm.
   * @param {string|null} [options.senderId] - The signed-in member who sends a game, on a device of their own.
   * @param {'person'|'scheduled'|'home-automation'|'scan'|'ambience'} [options.sendKind] - Who made the send, for the
   *   device's `play_on`. One that does not say counts as home automation.
   * @param {string} [options.screen] - The screen of the device the send names for itself, by its id in `screens`.
   * @returns {Promise<Object>} - Result with per-step outcomes + dispatchId
   */
  async execute(deviceId, query = {}, options = {}) {
    // A further screen's page id, saved somewhere before the two were one device, means the device.
    if (this.#deviceScreens && !this.#deviceScreens.isInside(deviceId)) deviceId = this.#deviceScreens.deviceOf(deviceId);
    const unknown = options.screen == null ? null : this.#sendScreens?.refusalOf(deviceId, options)
      ?? (this.#sendScreens ? null : { code: 'SCREEN_UNKNOWN', error: 'This device has no such screen' });
    if (unknown) return { ok: false, failedStep: 'load', ...unknown, deviceId, dispatchId: options.dispatchId ?? null };
    const ambient = typeof options.guardAmbience === 'function';
    if (ambient && this.#inflight.has(deviceId)) {
      return { ok: false, error: 'load already in flight', deviceId, dispatchId: options.dispatchId ?? null };
    }
    const generation = this.#ambientGeneration.get(deviceId) ?? 0;
    if (!ambient) this.#ambientGeneration.set(deviceId, generation + 1);
    else {
      const guard = options.guardAmbience;
      options = { ...options, guardAmbience: () =>
        (this.#ambientGeneration.get(deviceId) ?? 0) === generation && guard() === true };
      if (!options.guardAmbience()) return { ok: false, error: 'ambience guard rejected', deviceId, dispatchId: options.dispatchId ?? null };
    }
    // Newest wins per screen: every caller with a title registers as the latest request.
    // A phone that gave up waiting sends the same move again (same moveId). If the first one
    // loaded, answer with its result: loading twice restarts the item and left the phone
    // playing it too (2026-12-12, a slow tablet answered 0.15 s after the phone's 20 s limit).
    const moveKey = isMoveId(query?.moveId) ? `${deviceId}|${query.moveId}` : null;
    if (moveKey) {
      const now = this.#clock.now();
      for (const [key, seen] of this.#recentMoves) if (now - seen.at > RECENT_MOVE_MS) this.#recentMoves.delete(key);
      const loaded = this.#recentMoves.get(moveKey);
      // ...unless a hub speaker, settled, reports another track than the move starts at:
      // then the first load never landed (a speaker answers before it plays), so send it again.
      const elsewhere = loaded ? this.#moveLandedElsewhere(deviceId, query, loaded) : null;
      if (elsewhere) {
        this.#recentMoves.delete(moveKey);
        this.#logger.info?.('wake-and-load.move-resent', { deviceId, moveId: query.moveId, firstDispatchId: loaded.result?.dispatchId ?? null, ...elsewhere });
      } else if (loaded) {
        this.#logger.info?.('wake-and-load.move-repeated', { deviceId, moveId: query.moveId, firstDispatchId: loaded.result?.dispatchId ?? null });
        return { ...loaded.result, repeated: true };
      }
    }
    const asked = this.#gameLoads.ask(deviceId, query, options);
    if (asked?.refusal) return { ok: false, failedStep: 'load', ...asked.refusal, deviceId, dispatchId: options.dispatchId ?? null };
    const intent = ambient ? null : this.#intentOf(deviceId, query, options);
    const ticket = intent ? { play: String(query.play ?? query.display), intent } : null;
    const previous = this.#latestRequest.get(deviceId) ?? null;
    if (ticket) this.#latestRequest.set(deviceId, ticket);
    try {
      const result = await this.#admit(deviceId, query, options, ticket, previous);
      if (moveKey && result?.ok === true && !result.superseded) this.#recentMoves.set(moveKey, { at: this.#clock.now(), result });
      return result;
    } finally {
      asked?.done();
      if (ticket && this.#latestRequest.get(deviceId) === ticket) this.#latestRequest.delete(deviceId);
    }
  }

  /**
   * What a send is for, with the screen it means: the same title for another screen is another load. A person's is never
   * an automatic one's either: they end differently when the screen does not come on.
   */
  #intentOf(deviceId, query, options) {
    const chosen = this.#sendScreens?.chosen(deviceId, query, options);
    return loadIntent(query, { ...options, screen: chosen ? `${chosen.screen.id}|${chosen.automatic ? 'automatic' : 'person'}` : null });
  }

  /** A person's repeat joins the load under way and switches nothing on, but it does take back a switching off that waits. */
  #keepOn(deviceId, query, options) {
    const chosen = this.#sendScreens?.chosen(deviceId, query, options);
    if (!chosen || chosen.screen.display) this.#deviceService.get(deviceId)?.keepOn?.(chosen?.screen.display);
  }

  async #admit(deviceId, query, options, ticket, previous) {
    if (this.#inflight.has(deviceId)) {
      // Distinct queue intents must not be mistaken for a repeated wake tap.
      // Serialize operation envelopes through the existing per-screen wake.
      // A load for a DIFFERENT title is a new intent too (a newer share to the same screen):
      // folding it into the earlier one would play the old title and never the new. A repeat
      // of the running title folds in only while nothing different is queued behind it.
      if (this.#inflightAmbient.has(deviceId) && typeof options.guardAmbience !== 'function') {
        await this.#inflight.get(deviceId).catch(() => {});
        return this.#admit(deviceId, query, options, ticket, previous);
      }
      const inflightPlay = this.#inflightPlay.get(deviceId) ?? null;
      const folds = ticket && ticket.intent === inflightPlay && (!previous || previous.intent === ticket.intent);
      if (options.requirePlaybackConfirmation || query.itemAction || (ticket && !folds)) {
        await this.#inflight.get(deviceId).catch(() => {});
        if (ticket && this.#latestRequest.get(deviceId) !== ticket) {
          // A newer request arrived while this waited: it is the one that plays.
          this.#logger.info?.('wake-and-load.superseded', { deviceId, play: ticket.play });
          return { ok: false, superseded: true, error: 'superseded by a newer load', deviceId, dispatchId: options.dispatchId ?? null };
        }
        return this.#admit(deviceId, query, options, ticket, ticket);
      }
      this.#logger.info?.('wake-and-load.deduplicated', { deviceId });
      if (options.sendKind === 'person' && !options._isRetry) this.#keepOn(deviceId, query, options);
      return this.#inflight.get(deviceId);
    }

    let completedDispatchId = options.dispatchId;
    this.#inflightPlay.set(deviceId, this.#intentOf(deviceId, query, options));
    if (typeof options.guardAmbience === 'function') this.#inflightAmbient.add(deviceId);
    const promise = this.#executeInner(deviceId, query, options)
      .then(result => { completedDispatchId = result?.dispatchId || completedDispatchId; return result; })
      .finally(() => {
        this.#inflight.delete(deviceId);
        this.#inflightPlay.delete(deviceId);
        this.#inflightAmbient.delete(deviceId);
        if (completedDispatchId) this.#dispatchCorrelation.delete(completedDispatchId);
      });
    this.#inflight.set(deviceId, promise);
    return promise;
  }

  /** Whether something is being loaded on the device now, also while it is still waking up. */
  isLoading(deviceId) {
    if (this.#deviceScreens && !this.#deviceScreens.isInside(deviceId)) deviceId = this.#deviceScreens.deviceOf(deviceId);
    return this.#inflight.has(deviceId);
  }

  /**
   * Alias for `execute` — spec uses "run" terminology (§4.7). Both entry points
   * share the same dedup cache and option surface.
   */
  async run(deviceId, query = {}, options = {}) {
    return this.execute(deviceId, query, options);
  }

  /** A screen says a game that was sent there did not start (`{ deviceId, contentId, code }`, as the play meter hears it). */
  startFailed(report) { this.#gameLoads.startFailed(report); }

  async #executeInner(deviceId, query = {}, options = {}) {
    while (this.#deviceScreens?.settled(deviceId)) await this.#deviceScreens.settled(deviceId);
    const send = this.#identify(deviceId, query, options);
    const adopt = options.adoptSnapshot ?? null;
    const chosen = this.#sendScreens?.chosen(deviceId, query, options) ?? null;
    let game = adopt ? null : this.#gameLoads.of(deviceId, query, options, chosen?.address);
    let turned = null;
    if (chosen) {
      // Before `loading`, which would keep the chosen screen from becoming the main one.
      try { turned = await this.#turnTo(chosen, query, options, send, game); } finally { if (!turned || turned.result) game?.lost(); }
      if (turned.result) return turned.result;
      if (turned.fellBack && game) {
        game.over();
        game.takeBack();
        game = this.#gameLoads.of(deviceId, query, options);
      }
    }
    // The screens of a device do not change places during a load, so all of it goes to one of them.
    const loaded = this.#deviceScreens?.loading(deviceId) ?? null;
    // Watch the screen from the start of the dispatch: a cold page can start
    // playing before the load step returns (2026-12-09 living room: playing
    // 8.5 s before the URL-ack wait ended), and the outcome watchdog replays
    // what was seen here when it arms. Only a dispatch the watchdog can arm
    // for is watched: one naming content, or a hand-off that plays on arrival.
    const watched = adopt
      ? !!adopt.currentItem?.contentId && adopt.state !== 'paused'
      : !!game || ((!!resolveContentId(query) || !!this.#documentOf(query)) && !isPausedQuery(query));
    const observer = watched ? observeScreen({ gateway: this.#screenGateway, clock: this.#clock }, deviceId) : UNWATCHED;
    let result = null;
    try {
      result = await this.#runDispatch(deviceId, query, options, observer, game, send, turned);
      if (turned) result.screen = { id: turned.screen.id, name: turned.screen.name };
      return result;
    } finally {
      if (result?.ok !== true) game?.lost();
      observer.release();
      // The page says what it plays shortly after it took it; only then can it be moved.
      if (loaded) this.#scheduler.after(REPORTED_MS, loaded);
    }
  }

  /**
   * Turns the device to the screen the send means, after asking whether that screen takes it at all.
   * @returns {Promise<{ screen: object, power: object|null, asked: boolean, fellBack?: boolean } | { result: object }>}
   */
  async #turnTo(chosen, query, options, { dispatchId, startTime }, game) {
    const { deviceId, address } = chosen;
    const screen = { id: chosen.screen.id, name: chosen.screen.name };
    const result = { ok: false, deviceId, dispatchId, steps: {}, screen };
    const documentId = options.adoptSnapshot ? null : this.#documentOf(query);
    const unfit = (documentId ? this.#documentRefusal(address, isDisplayQuery(query)) : null)
      ?? (game ? await this.#gameRefusal(address, game) : null);
    const refuse = (refusal) => ({ result: { ...this.#refuseLoad(result, { deviceId, dispatchId, refusal, startTime }),
      ...(refusal.otherScreens && { otherScreens: refusal.otherScreens }) } });
    const send = {
      since: options._since,
      startTime,
      isStopped: () => Boolean(options.isCancelled?.()) || (!!options.guardAmbience && !options.guardAmbience()),
      mayWrite: async () => { try { return !options.authorizeDispatch || await options.authorizeDispatch() === true; } catch { return false; } },
      shows: at => !(documentId && this.#documentRefusal(at, isDisplayQuery(query))) && (!game || (!this.#loadRefusal(at, { command: 'display' }) && game.runsOn(at))),
    };
    if (unfit) {
      const instead = chosen.automatic ? await this.#sendScreens.fallBack(chosen, send, unfit.error ?? `It does not take ${unfit.group}`) : null;
      if (!instead?.fellBack) return refuse(instead?.refusal ?? unfit);
      this.#emitProgress(deviceId, dispatchId, 'power', 'running');
      return { ...instead, asked: false, before: this.#secondTry.openOn(deviceId) };
    }
    const before = this.#secondTry.openOn(deviceId);
    this.#emitProgress(deviceId, dispatchId, 'power', 'running');
    const turned = await this.#sendScreens.turnTo(chosen, send);
    // Whoever asked for the screen to be switched on is told that it was, also when nothing is loaded then.
    if (turned.power && !turned.fellBack) result.steps.power = turned.power;
    if (turned.refusal) return refuse(turned.refusal);
    // One that goes to another screen is still asked about there, and may be refused (#runDispatch).
    if (!turned.fellBack && typeof options.guardAmbience !== 'function') this.#secondTry.begins(deviceId, dispatchId, before);
    const totalElapsedMs = this.#clock.now() - startTime;
    if (turned.stopped) {
      this.#logger.info?.('wake-and-load.cancelled', { deviceId, dispatchId, afterStep: 'power' });
      return { result: Object.assign(result, { error: 'Dispatch cancelled', cancelled: true, failedStep: 'power', totalElapsedMs }) };
    }
    if (turned.notOn) {
      const { code, error, otherScreens } = turned.notOn;
      this.#emitProgress(deviceId, dispatchId, 'power', 'failed', { error, code, screen, otherScreens });
      Object.assign(result, { error, code, otherScreens, failedStep: 'power', totalElapsedMs });
      if (turned.power.verifyFailed && !options._isRetry && options.deferredRetry !== false) {
        this.#secondTry.schedule(deviceId, dispatchId, query, { ...options, _since: startTime }, game);
      }
      return { result };
    }
    return { ...turned, asked: !turned.fellBack, before };
  }

  /** The id of a send and when it began, with what its progress events carry. */
  #identify(deviceId, query, options) {
    const startTime = this.#clock.now();
    // A caller that supplies its own dispatchId can correlate the whole cast
    // in its own logs; one that doesn't gets a server-minted id and is
    // invisible from the client side. Record WHICH, so "the app logged the
    // steps but never logged initiating them" is answerable from one line
    // instead of a code audit (2026-08-12 session review).
    const clientSuppliedDispatchId = typeof options.dispatchId === 'string' && options.dispatchId.length > 0;
    const dispatchId = clientSuppliedDispatchId ? options.dispatchId : this.#createDispatchId();
    if (options.correlation && typeof options.correlation === 'object') {
      const correlation = Object.fromEntries(Object.entries(options.correlation)
        .filter(([key]) => ['callId', 'attemptId', 'callerId', 'phonePeerId', 'tvPeerId', 'state'].includes(key)));
      this.#dispatchCorrelation.set(dispatchId, correlation);
      this.#logger.info?.('wake-and-load.correlated', { deviceId, dispatchId, ...correlation });
    }
    // A move (the phone's Move): its id rides every progress event, so the start
    // status on device-start:<target> names the move and the paused source screen
    // can tell its own move started (shared/contracts/media/move.mjs).
    if (isMoveId(query?.moveId)) {
      this.#dispatchCorrelation.set(dispatchId, { ...(this.#dispatchCorrelation.get(dispatchId) || {}), moveId: query.moveId });
    }
    return { dispatchId, startTime, clientSuppliedDispatchId };
  }

  /** @param {{ power: object|null, asked: boolean, before: object|null }|null} turned  the device was turned to the screen the send means */
  async #runDispatch(deviceId, query, options, observer, game, { dispatchId, startTime, clientSuppliedDispatchId }, turned) {
    const adoptSnapshot = options.adoptSnapshot ?? null;
    // Who started this (RQ-STEER-21, RQ-PLAY-10). A dispatch nobody named —
    // Home Assistant buttons, schedules, triggers — is an automation: screens
    // name it in notes and never turn it into an Add-only append.
    const commandOrigin = options.origin && typeof options.origin === 'object'
      ? options.origin : AUTOMATION_ORIGIN;
    const isAdopt = !!adoptSnapshot;
    // On a device with several screens it is the main one that loads: with the TV off that is the one beside it,
    // which has nothing to switch on.
    const device = this.#deviceService.get(this.#deviceScreens?.pageOf(this.#deviceScreens.placeOf(deviceId)) ?? deviceId);

    const result = {
      ok: false,
      deviceId,
      dispatchId,
      steps: {},
      canProceed: false,
      allowOverride: false,
      coldWake: false,
      cameraAvailable: true
    };
    // Wait for the caller's grant first, then check the live generation
    // synchronously. A failed policy read must never trigger a URL retry.
    const authorize = options.authorizeDispatch ? async () => {
      try { return await options.authorizeDispatch() === true; }
      catch { return false; }
    } : undefined;
    const stopIfCancelled = (afterStep, allowed = true) => {
      if (allowed && !options.isCancelled?.() && (!options.guardAmbience || options.guardAmbience())) return false;
      result.error = 'Dispatch cancelled';
      result.cancelled = true;
      result.failedStep = afterStep;
      result.totalElapsedMs = this.#clock.now() - startTime;
      this.#logger.info?.('wake-and-load.cancelled', { deviceId, dispatchId, afterStep });
      return true;
    };

    if (!device) {
      if (!isAdopt && isBrowserScreen(deviceId) && isDisplayQuery(query) && this.#sessionControlService && this.#screenGateway) {
        if (authorize && stopIfCancelled('load', await authorize())) return result;
        return this.#loadBrowserScreen(deviceId, query, { dispatchId, startTime, origin: commandOrigin, game });
      }
      return { ok: false, error: 'Device not found', deviceId, dispatchId };
    }

    // A playback-hub speaker has no screen to wake or load: its load is the
    // hub's play command (HubSpeakerLoad). Same progress stream, no retry.
    // Its outcome is watched like a screen's: on its device-state, with this
    // service's timer, after delivery (HubSpeakerLoad narrates link / fetch /
    // start and confirms or fails `not-sounding`).
    if (this.#hubSpeakerLoad?.owns(deviceId, device)) {
      const gateway = this.#screenGateway;
      const watch = gateway?.canObserveDeviceState?.() ? {
        observe: (listener) => gateway.subscribeDeviceState(deviceId, listener),
        after: (ms, task) => this.#scheduler.after(ms, task),
        // What the speaker was playing before the cast (read before the hub command).
        current: () => {
          const live = this.#deviceLivenessService?.getLastSnapshot?.(deviceId) ?? null;
          return live && live.online !== false ? live.snapshot ?? null : null;
        },
      } : null;
      if (authorize && stopIfCancelled('load', await authorize())) return result;
      return this.#hubSpeakerLoad.load(deviceId, query, {
        device, dispatchId, startTime, adoptSnapshot, watch,
        requirePlaybackConfirmation: options.requirePlaybackConfirmation === true,
        isCancelled: options.isCancelled ?? null,
        emit: (step, status, extra) => this.#emitProgress(deviceId, dispatchId, step, status, extra),
      });
    }

    if (isAdopt && !this.#sessionControlService) {
      return {
        ok: false,
        error: 'Session control not configured for adopt-snapshot',
        deviceId,
        dispatchId,
      };
    }

    // The paged document this load opens, or null.
    const documentId = isAdopt ? null : this.#documentOf(query);

    // A screen that said what it takes and shows no documents is refused now, before anything is switched on.
    if (documentId && !turned?.asked) {
      const refusal = this.#documentRefusal(deviceId, isDisplayQuery(query));
      if (refusal) return this.#refuseLoad(result, { deviceId, dispatchId, refusal, startTime });
    }
    if (game && !turned?.asked) {
      const refusal = await this.#gameRefusal(deviceId, game);
      if (refusal) return this.#refuseLoad(result, { deviceId, dispatchId, refusal, startTime });
    }

    if (!turned?.asked && typeof options.guardAmbience !== 'function') this.#secondTry.begins(deviceId, dispatchId, turned?.before);

    // --- Step 1: Power On ---
    // Self-powered surfaces (touch panels, speakers) declare content_control but no
    // device_control: there is nothing to switch on and no state sensor to verify
    // against. Skip the step rather than hard-failing the whole dispatch.
    //
    // The predicate is 'deviceControl', NOT 'power' — getCapabilities() emits no
    // `power` key, so hasCapability('power') is always false. (That is exactly why
    // the Step 4b block at ~line 294 has never executed; see the plan's Known Issue.)
    const canPowerOn = device.hasCapability('deviceControl');

    if (!turned) this.#emitProgress(deviceId, dispatchId, 'power', 'running');
    this.#logger.info?.('wake-and-load.power.start', {
      deviceId,
      dispatchId,
      canPowerOn,
      dispatchIdSource: clientSuppliedDispatchId ? 'client' : 'server',
    });

    if (stopIfCancelled('power', authorize && await authorize())) return result;
    const powerResult = turned?.power ? turned.power : canPowerOn
      ? await (options._isRetry ? device.powerOn(undefined, { since: options._since }) : device.powerOn())
      : { ok: true, skipped: 'no_device_control' };
    result.steps.power = powerResult;
    if (stopIfCancelled('power')) return result;

    // Three outcomes to distinguish:
    //   1. ok:false, no verifyFailed -> script dispatch failed. Fatal.
    //   2. ok:false, verifyFailed:true -> script dispatched, sensor didn't confirm
    //      within adapter budget. Non-fatal: fall through to verify step, which
    //      gets a second chance via DisplayReadinessPolicy.isReady().
    //   3. ok:true -> proceed normally.
    if (!powerResult.ok && !powerResult.verifyFailed) {
      this.#emitProgress(deviceId, dispatchId, 'power', 'failed', { error: powerResult.error });
      this.#logger.error?.('wake-and-load.power.failed', { deviceId, dispatchId, error: powerResult.error });
      result.error = powerResult.error;
      result.failedStep = 'power';
      result.totalElapsedMs = this.#clock.now() - startTime;
      return result;
    }

    if (!powerResult.ok && powerResult.verifyFailed) {
      this.#emitProgress(deviceId, dispatchId, 'power', 'unverified', { error: powerResult.error });
      this.#logger.warn?.('wake-and-load.power.unverified', {
        deviceId, dispatchId, error: powerResult.error, elapsedMs: powerResult.elapsedMs
      });
    } else {
      this.#emitProgress(deviceId, dispatchId, 'power', 'done', { verified: powerResult.verified });
      this.#logger.info?.('wake-and-load.power.done', {
        deviceId, dispatchId, verified: powerResult.verified, elapsedMs: powerResult.elapsedMs
      });
    }

    // --- Step 2: Verify Display ---
    // Skip redundant check if powerOn already confirmed the display is on,
    // or if the device has no sensor (verifySkipped). Only invoke the
    // readiness policy when power-on couldn't verify on its own.
    const alreadyVerified = powerResult.verified === true;
    // `skipped` covers self-powered devices, which have no sensor to consult at all;
    // without this they fall into readinessPolicy.isReady() and fail with 'no_sensor'
    // plus a spurious 45s retry.
    const noSensor = powerResult.verifySkipped === 'no_state_sensor'
      || powerResult.skipped === 'no_device_control';

    if (alreadyVerified || noSensor) {
      const skipReason = alreadyVerified ? 'power_on_verified' : 'no_sensor';
      this.#emitProgress(deviceId, dispatchId, 'verify', 'done', { skipped: skipReason });
      this.#logger.info?.('wake-and-load.verify.skipped', { deviceId, dispatchId, reason: skipReason });
      result.steps.verify = { ready: true, skipped: skipReason };
    } else {
      this.#emitProgress(deviceId, dispatchId, 'verify', 'running');
      this.#logger.info?.('wake-and-load.verify.start', { deviceId, dispatchId });

      const readiness = await this.#readinessPolicy.isReady(deviceId);
      result.steps.verify = readiness;

      if (!readiness.ready) {
        this.#emitProgress(deviceId, dispatchId, 'verify', 'failed', { reason: readiness.reason });
        this.#logger.warn?.('wake-and-load.verify.failed', { deviceId, dispatchId, reason: readiness.reason });
        result.failedStep = 'verify';
        result.error = 'Display did not turn on';
        result.allowOverride = true; // Phone can choose "Connect anyway"
        result.totalElapsedMs = this.#clock.now() - startTime;
        if (!options._isRetry && options.deferredRetry !== false) {
          this.#secondTry.schedule(deviceId, dispatchId, query, { ...options, _since: startTime }, game);
        }
        return result;
      }

      this.#emitProgress(deviceId, dispatchId, 'verify', 'done');
      this.#logger.info?.('wake-and-load.verify.done', { deviceId, dispatchId });
    }

    if (stopIfCancelled('verify')) return result;

    // --- Step 3: Set Volume ---
    const volumeLevel = options.keepVolume ? null : query.volume != null ? Number(query.volume) : device.defaultVolume;

    // A screen with no volume of its own (a page on a computer) sets the level it plays at itself.
    const onPage = !options.keepVolume && query.volume != null && !device.hasCapability('volume') && Boolean(this.#sessionControlService);
    const setLevel = onPage
      ? () => this.#sessionControlService.config(deviceId, { setting: 'volume', value: volumeLevel, commandId: this.#createDispatchId() })
      : () => device.setVolume(volumeLevel);

    this.#volumeRetries.delete(deviceId); // an earlier load's level no longer counts
    if (volumeLevel != null && (onPage || device.hasCapability('volume'))) {
      this.#emitProgress(deviceId, dispatchId, 'volume', 'running');
      this.#logger.info?.('wake-and-load.volume.start', { deviceId, dispatchId, level: volumeLevel });

      if (authorize && stopIfCancelled('volume', await authorize())) return result;
      try {
        const volumeResult = await this.#scheduler.withDeadline(setLevel(), {
          milliseconds: VOLUME_TIMEOUT_MS,
          errorFactory: () => new Error('timeout'),
        });
        result.steps.volume = volumeResult;
        this.#emitProgress(deviceId, dispatchId, 'volume', 'done', { level: volumeLevel });
        this.#logger.info?.('wake-and-load.volume.done', { deviceId, dispatchId, level: volumeLevel, ok: volumeResult.ok });
        if (!volumeResult.ok && ['off', 'unavailable'].includes(volumeResult.reason) && result.steps.power?.verified)
          void this.#setVolumeWhenReady(device, deviceId, dispatchId, volumeLevel, options.isCancelled);
      } catch (err) {
        result.steps.volume = { ok: false, error: err.message };
        this.#emitProgress(deviceId, dispatchId, 'volume', 'done', { warning: err.message });
        this.#logger.warn?.('wake-and-load.volume.failed', { deviceId, dispatchId, level: volumeLevel, error: err.message });
      }
      // Asked to make no sound, it must not play aloud.
      if (onPage && volumeLevel === 0 && !result.steps.volume?.ok) {
        const error = 'This screen could not be muted, so nothing was started';
        this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error });
        Object.assign(result, { error, code: 'NOT_MUTED', failedStep: 'volume', totalElapsedMs: this.#clock.now() - startTime });
        this.#logger.warn?.('wake-and-load.volume.not-muted', { deviceId, dispatchId });
        return result;
      }
    } else {
      result.steps.volume = { skipped: true };
      this.#logger.debug?.('wake-and-load.volume.skipped', {
        deviceId,
        dispatchId,
        reason: options.keepVolume ? 'kept' : volumeLevel == null ? 'no_volume_param' : 'no_volume_capability'
      });
    }

    if (stopIfCancelled('volume')) return result;

    // Remove volume from query so it's not passed to the frontend URL.
    // A game is its own app on the screen: nothing else about it is sent.
    const contentQuery = game ? game.contentQuery : { ...query };
    delete contentQuery.volume;

    // Trigger end-behavior — propagate to the frontend via both the WS envelope
    // params and the URL fallback. The Player appends a virtual side-effect
    // tail item to the queue when these are present (see useQueueController).
    if (!game && options.endBehavior && options.endBehavior !== 'nothing') {
      contentQuery.endBehavior = options.endBehavior;
      contentQuery.endDeviceId = deviceId;
      if (options.endLocation) contentQuery.endLocation = options.endLocation;
    }

    // What the screen does when this programme plays through (cast mode:
    // screen off by default). Rides in contentQuery, so it reaches the screen
    // by the WS queue op AND by the cold-wake URL.
    // A document has no end to play to, nor has a game.
    if (Object.keys(contentQuery).length > 0 && !adoptSnapshot && !documentId && !game) {
      const end = resolveCastEndOfQueue(contentQuery, {
        origin: commandOrigin,
        canPowerOff: device.hasCapability?.('deviceControl') === true,
        endBehavior: options.endBehavior ?? null,
      });
      if (end.mode) contentQuery.endOfQueue = end.mode;
      else delete contentQuery.endOfQueue;
      this.#logger.info?.('wake-and-load.end-of-queue', { deviceId, dispatchId, mode: end.mode, reason: end.reason });
    }

    // --- Step 4: Prepare Content ---
    this.#emitProgress(deviceId, dispatchId, 'prepare', 'running');
    // Camera check (~4s on cold trigger) only matters for camera-using flows.
    const skipCameraCheck = !this.#contentRequiresCamera(contentQuery);
    this.#logger.info?.('wake-and-load.prepare.start', { deviceId, dispatchId, skipCameraCheck });

    if (authorize && stopIfCancelled('prepare', await authorize())) return result;
    const prepResult = await device.prepareForContent({ skipCameraCheck });
    result.steps.prepare = prepResult;
    if (stopIfCancelled('prepare')) return result;

    if (!prepResult.ok) {
      this.#emitProgress(deviceId, dispatchId, 'prepare', 'failed', { error: prepResult.error });
      this.#logger.error?.('wake-and-load.prepare.failed', { deviceId, dispatchId, error: prepResult.error });
      result.error = prepResult.error;
      result.failedStep = 'prepare';
      result.totalElapsedMs = this.#clock.now() - startTime;
      return result;
    }

    this.#emitProgress(deviceId, dispatchId, 'prepare', 'done');
    this.#logger.info?.('wake-and-load.prepare.done', { deviceId, dispatchId });

    const coldWake = !!prepResult.coldRestart;
    // cameraAvailable propagation:
    //   - true:  camera verified present
    //   - false: camera verified missing/unreachable (gate camera-required flows)
    //   - null:  not checked (skipCameraCheck) — consumers must NOT treat as failure
    // When the adapter skipped the check, surface null so downstream callers can
    // distinguish "we didn't look" from "camera doesn't work".
    const cameraAvailable = prepResult.cameraSkipped
      ? null
      : prepResult.cameraAvailable !== false;

    // --- Step 4b: Re-verify TV power ---
    // The prepare phase can take 20-30s (ADB camera probe, kiosk
    // foreground verification). TVs with CEC auto-sleep or energy-saver may
    // power off during this window because no active content is displayed.
    // Re-check and power on again if needed before loading content.
    if (device.hasCapability('power')) {
      if (stopIfCancelled('powerRecheck', authorize && await authorize())) return result;
      const postPreparePower = await device.powerOn();
      if (postPreparePower.ok && postPreparePower.wasPoweredOff) {
        this.#logger.warn?.('wake-and-load.power.re-verified', {
          deviceId,
          dispatchId,
          reason: 'tv-powered-off-during-prepare',
          elapsedMs: postPreparePower.elapsedMs
        });
        result.steps.powerRecheck = { restarted: true, elapsedMs: postPreparePower.elapsedMs };
      } else {
        this.#logger.debug?.('wake-and-load.power.still-on', { deviceId, dispatchId });
        result.steps.powerRecheck = { restarted: false };
      }
    }

    // --- Step 5: Pre-warm transcode (best-effort) ---
    // Skipped entirely on adopt path — the snapshot already describes the
    // intended media; no queue resolution or transcode needed.
    // Runs for BOTH queue= and play= dispatches: prewarm resolves containers
    // (show/album → concrete first playable) through the same queue
    // resolution the screens use, which (a) warms the transcode before the
    // device asks for it and (b) gives the playback watchdog a concrete
    // child contentId — a play=<container> dispatch previously armed the
    // watchdog with the container id, which can never match the flat episode
    // key the device reports, causing false `playback: timeout` (2026-07-14
    // Bluey dispatch).
    //
    // Bounded by an injected deadline: the result is only read if it arrives
    // in time, and it is applied here — never by a late continuation — so a
    // prewarm that lands after the load cannot touch the in-flight query.
    let prewarmResult = null;
    // Concrete ids of the resolved queue (for the playback watchdog). Kept out
    // of contentQuery: they are evidence, not something to send the screen.
    let resolvedQueueContentIds = [];
    // Set when the prewarm skipped before resolving the queue: the watchdog
    // resolves it later, only if the screen's report needs it.
    let deferredQueueContentIds = null;
    let prewarmTimedOut = false;
    const prewarmRef = contentQuery.queue || contentQuery.play || contentQuery['play-next'];
    // A camera (Show briefly, RQ-PLAY-11) is a live feed, not catalog content:
    // there is nothing to resolve or transcode.
    const isCameraRef = typeof prewarmRef === 'string' && prewarmRef.startsWith('camera:');
    // A device that streams on its own (the phone app) has nothing to prewarm.
    const prewarmWanted = typeof device.wantsPrewarm !== 'function' || device.wantsPrewarm();
    if (!isAdopt && this.#prewarmService && prewarmRef && !isCameraRef && prewarmWanted) {
      this.#emitProgress(deviceId, dispatchId, 'prewarm', 'running');
      this.#logger.info?.('wake-and-load.prewarm.start', { deviceId, dispatchId, contentRef: prewarmRef });

      const deadlineMs = this.#prewarmDeadlineMs;
      const deadlineError = new Error('timeout');
      // deviceId lets a look's prepare on this screen (info view) be reused.
      const prewarmOptions = {
        shuffle: contentQuery.shuffle === '1' || contentQuery.shuffle === 'true',
        // `startItem`: the item the queue begins at (a restarted episode, a
        // hand-off); the screen passes it to /api/v1/queue as `start`.
        ...(typeof contentQuery.startItem === 'string' && contentQuery.startItem ? { start: contentQuery.startItem } : {}),
        deviceId,
      };
      if (authorize && stopIfCancelled('prewarm', await authorize())) return result;
      const prewarmWork = Promise.resolve().then(() => this.#prewarmService.prewarm(prewarmRef, prewarmOptions));
      try {
        try {
          prewarmResult = await this.#scheduler.withDeadline(prewarmWork, {
            milliseconds: deadlineMs,
            errorFactory: () => deadlineError,
          });
        } catch (err) {
          if (err !== deadlineError) throw err;
          prewarmTimedOut = true;
          prewarmResult = null;
          result.steps.prewarm = { ok: false, reason: 'timeout', deadlineMs };
          this.#logger.warn?.('wake-and-load.prewarm.timeout', {
            deviceId, dispatchId, contentRef: prewarmRef, deadlineMs,
          });
          // Observe the abandoned work so a late result is visible and a late
          // rejection is never unhandled. It is logged only — never applied.
          prewarmWork.then(
            (late) => this.#logger.warn?.('wake-and-load.prewarm.late', {
              deviceId, dispatchId, contentRef: prewarmRef, status: late?.status ?? null,
              contentId: late?.contentId ?? null, elapsedMs: this.#clock.now() - startTime,
            }),
            (lateErr) => this.#logger.warn?.('wake-and-load.prewarm.late', {
              deviceId, dispatchId, contentRef: prewarmRef, error: lateErr?.message ?? String(lateErr),
              elapsedMs: this.#clock.now() - startTime,
            }),
          );
        }
        if (Array.isArray(prewarmResult?.queueContentIds)) {
          resolvedQueueContentIds = prewarmResult.queueContentIds.filter((id) => typeof id === 'string' && id);
        }
        if (prewarmTimedOut) {
          // result.steps.prewarm already records the timeout.
        } else if (prewarmResult?.status === 'ok') {
          contentQuery.prewarmToken = prewarmResult.token;
          contentQuery.prewarmContentId = prewarmResult.contentId;
          const reusedPrepare = prewarmResult.reused === true;
          result.steps.prewarm = { ok: true, contentId: prewarmResult.contentId, ...(reusedPrepare ? { reused: true } : {}) };
          this.#logger.info?.('wake-and-load.prewarm.done', {
            deviceId, dispatchId, contentId: prewarmResult.contentId, token: prewarmResult.token, reused: reusedPrepare
          });
        } else if (prewarmResult?.status === 'failed') {
          result.steps.prewarm = {
            ok: false,
            reason: prewarmResult.reason,
            permanent: !!prewarmResult.permanent,
            error: prewarmResult.error,
          };
          this.#logger.warn?.('wake-and-load.prewarm.failed', {
            deviceId, dispatchId,
            reason: prewarmResult.reason,
            permanent: !!prewarmResult.permanent,
            error: prewarmResult.error,
          });

          if (prewarmResult.permanent) {
            this.#emitProgress(deviceId, dispatchId, 'prewarm', 'failed', {
              reason: prewarmResult.reason,
              permanent: true,
            });
            result.error = `Content unresolvable: ${prewarmResult.reason}`;
            result.failedStep = 'prewarm';
            result.permanent = true;
            result.totalElapsedMs = this.#clock.now() - startTime;
            return result;
          }
        } else if (prewarmResult?.status === 'skipped') {
          result.steps.prewarm = { skipped: true, reason: prewarmResult.reason || 'unknown' };
          const queueDeferred = prewarmResult.queueDeferred === true
            && typeof this.#prewarmService.queueContentIds === 'function';
          if (queueDeferred) {
            deferredQueueContentIds = () => this.#prewarmService.queueContentIds(prewarmRef, prewarmOptions);
          }
          this.#logger.info?.('wake-and-load.prewarm.skipped', {
            deviceId, dispatchId, reason: prewarmResult.reason || 'unknown',
            resolvedQueueItems: resolvedQueueContentIds.length,
            ...(queueDeferred ? { queueDeferred: true } : {}),
          });
        } else {
          // Unknown/malformed return — treat as failure rather than hiding it
          result.steps.prewarm = { ok: false, reason: 'unknown-status', raw: prewarmResult };
          this.#logger.warn?.('wake-and-load.prewarm.unknown-status', {
            deviceId, dispatchId, raw: prewarmResult
          });
        }
      } catch (err) {
        result.steps.prewarm = { ok: false, error: err.message };
        this.#logger.warn?.('wake-and-load.prewarm.failed', { deviceId, dispatchId, error: err.message });
      }
      if (result.steps.prewarm?.ok !== false) {
        this.#emitProgress(deviceId, dispatchId, 'prewarm', 'done');
      } else if (!result.steps.prewarm?.permanent) {
        // Transient failure: emit done with warning so the frontend
        // wake-progress hook doesn't leave the step stuck on 'running'.
        // Permanent failures already emitted 'failed' above and short-circuited.
        this.#emitProgress(deviceId, dispatchId, 'prewarm', 'done', {
          warning: result.steps.prewarm.reason || result.steps.prewarm.error,
        });
      }
    } else {
      const reason = isAdopt
        ? 'adopt-mode'
        : (prewarmRef ? 'no service' : 'no content ref');
      result.steps.prewarm = { skipped: true, reason };
    }

    // --- Step 6: Load Content (or Adopt) ---
    // Composition resolves a missing screen_path (fuzzy match, then default)
    // when the device is built; this guard only covers a device constructed
    // without that resolver. The legacy /tv app is retired.
    const screenPath = device.screenPath || '/screen/living-room';
    if (stopIfCancelled('prewarm')) return result;

    if (isAdopt) {
      this.#emitProgress(deviceId, dispatchId, 'load', 'running', { method: 'adopt-snapshot' });
      this.#logger.info?.('wake-and-load.adopt.start', { deviceId, dispatchId });

      const envelope = this.#screenGateway.buildCommand({
        targetDevice: deviceId,
        command: 'adopt-snapshot',
        commandId: dispatchId,
        // A paused screen moved to an idle one stays paused (RQ-PLACE-13).
        params: { snapshot: adoptSnapshot, autoplay: adoptSnapshot?.state !== 'paused' },
      });

      const adoptBaseline = this.#deviceLivenessService?.getLastSnapshot?.(deviceId)?.snapshot ?? null;
      if (authorize && stopIfCancelled('load', await authorize())) return result;
      const adoptResult = await this.#sessionControlService.sendCommand(envelope);
      if (adoptResult && adoptResult.ok === true) {
        result.steps.load = { ok: true, method: 'adopt-snapshot', commandId: dispatchId };
        this.#emitProgress(deviceId, dispatchId, 'load', 'done', { method: 'adopt-snapshot' });
        this.#logger.info?.('wake-and-load.adopt.done', { deviceId, dispatchId });
      } else {
        const errMsg = adoptResult?.error || 'adopt-snapshot failed';
        this.#emitProgress(deviceId, dispatchId, 'load', 'failed', {
          error: errMsg,
          code: adoptResult?.code,
        });
        this.#logger.error?.('wake-and-load.adopt.failed', {
          deviceId, dispatchId, error: errMsg, code: adoptResult?.code,
        });
        result.steps.load = {
          ok: false,
          method: 'adopt-snapshot',
          error: errMsg,
          code: adoptResult?.code,
        };
        result.error = errMsg;
        result.failedStep = 'load';
        result.totalElapsedMs = this.#clock.now() - startTime;
        return result;
      }

      // Adopt completed — fall through to the "All steps passed" block.
      result.ok = true;
      result.canProceed = true;
      result.coldWake = coldWake;
      result.cameraAvailable = cameraAvailable;
      result.totalElapsedMs = this.#clock.now() - startTime;
      this.#logger.info?.('wake-and-load.complete', {
        deviceId, dispatchId, totalElapsedMs: result.totalElapsedMs, mode: 'adopt',
      });
      // A hand-off that plays on arrival is started only when the screen
      // reports the adopted item playing; without this its start stayed at
      // "delivered" and the sender's handle read Starting… forever. A paused
      // move is not watched: it never plays by itself.
      const adoptedContentId = adoptSnapshot?.currentItem?.contentId ?? null;
      if (adoptedContentId && adoptSnapshot?.state !== 'paused') {
        this.#armReceiverOutcomeWatchdog({
          deviceId, dispatchId,
          contentQuery: { contentId: adoptedContentId },
          outcomeBaseline: adoptBaseline,
          commandAcknowledged: true,
          observer,
        });
      }
      return result;
    }

    this.#emitProgress(deviceId, dispatchId, 'load', 'running');
    this.#logger.info?.('wake-and-load.load.start', { deviceId, dispatchId, query: contentQuery });

    const screenName = screenPath.replace(/^\/screen\//, '');
    const hasContentQuery = Object.keys(contentQuery).length > 0;
    // What goes to a warm screen as a `display` command: an ambience picture, a document and a game. Any other
    // picture goes by page address.
    const displayByCommand = isDisplayQuery(contentQuery) && (typeof options.guardAmbience === 'function' || !!documentId || !!game);
    const hasAcknowledgedContent = displayByCommand || !!resolveContentId(contentQuery);

    // --- WS-first delivery ---
    // Gate on TWO signals:
    //   1. subscriberCount > 0  — someone is listening on the homeline topic
    //   2. liveness.isFresh()    — a real command handler is mounted (Task 8)
    // Subscriber count alone trusts stale subscribers; liveness adds positive
    // proof a useCommandAckPublisher is actually running on the screen.
    const liveness = this.#commandHandlerLivenessService;
    const warmPrepare = !coldWake && hasContentQuery && !!this.#screenGateway;
    const subscriberCount = warmPrepare ? this.#screenGateway.screenSubscriberCount(deviceId) ?? 0 : 0;
    const handlerFresh = liveness ? liveness.isFresh(deviceId) : false;
    let wsDelivered = false;
    let wsAttempted = false;
    let wsSkipReason = null;
    let wsErrorMessage = null;
    let outcomeCommandAcknowledged = false;
    // Set when the receiver applied the command differently than asked —
    // Add only turns a play-now into an add (RQ-PLAY-10).
    let receiverAppliedAs = null;
    const outcomeBaseline = this.#deviceLivenessService?.getLastSnapshot?.(deviceId)?.snapshot ?? null;
    // A game coming or going: the screen's own no is final. Its page address would open what it refused, or take
    // away a game that could not be saved.
    const overGame = !!game || showsGame(outcomeBaseline);
    const refusedByScreen = (ack) => {
      if (!overGame || ack?.ok !== false || typeof ack.code !== 'string') return null;
      if (game) game.reached = false;
      const error = ack.error || 'The screen refused the request';
      this.#logger.warn?.('wake-and-load.load.refused-by-screen', { deviceId, dispatchId, code: ack.code, error });
      this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error, code: ack.code });
      result.steps.load = { ok: false, error, code: ack.code };
      return Object.assign(result, { error, code: ack.code, failedStep: 'load', totalElapsedMs: this.#clock.now() - startTime });
    };

    if (warmPrepare) {
      this.#logger.info?.('wake-and-load.load.ws-check', {
        deviceId, dispatchId, subscriberCount, handlerFresh,
      });

      if (subscriberCount === 0) {
        wsSkipReason = 'no-subscribers';
      } else if (liveness && !handlerFresh) {
        wsSkipReason = 'handler-stale';
      }

      if (!wsSkipReason) {
        try {
          // Resolve contentId from the query using the same priority order as
          // WebSocketContentAdapter. If nothing resolves, skip WS-first and let
          // the URL fallback handle it.
          const resolved = displayByCommand ? { contentId: contentQuery.display, resolvedKey: 'display' } : resolveContentId(contentQuery);
          if (!resolved) {
            throw new Error('ws-first.no-contentId');
          }
          const { contentId: resolvedContentId, resolvedKey } = resolved;
          const requestedOp = isLoadContentQueueOp(contentQuery.op) ? contentQuery.op : 'play-now';
          const passThroughOpts = { ...contentQuery };
          delete passThroughOpts[resolvedKey];
          delete passThroughOpts.op;

          // op and contentId are stripped from `options` above; the canonical values
          // here cannot be clobbered by stray query keys.
          // Reuse dispatchId as commandId — matches the adopt-snapshot pattern
          // a few lines up and keeps all correlated logs tied to one id.
          const envelope = this.#screenGateway.buildCommand({
            targetDevice: deviceId,
            command: displayByCommand ? 'display' : 'queue',
            commandId: dispatchId,
            params: displayByCommand ? displayParams(resolvedContentId, contentQuery) : (itemActionParams(contentQuery) ?? { ...passThroughOpts, op: requestedOp, contentId: resolvedContentId }),
            origin: commandOrigin,
          });
          if (stopIfCancelled('load', authorize && await authorize())) return result;
          // The capability gate (step 3), for loads too: a receiver that said what it takes and does not take
          // this load is refused here, now, not after a round trip (or a URL load that would do something else).
          const refusal = this.#loadRefusal(deviceId, envelope);
          if (refusal) return this.#refuseLoad(result, { deviceId, dispatchId, refusal, startTime });
          wsAttempted = true;

          // Armed before the command goes out, so a fast answer cannot be missed. The wait is the shared one:
          // device-ack:<id>, the same topic every other command's answer comes on.
          const ackStart = this.#clock.now();
          const pendingAck = this.#screenGateway.awaitCommandAck(deviceId, dispatchId, overGame ? GAME_ACK_TIMEOUT_MS : ACK_TIMEOUT_MS);
          if (!pendingAck) throw new Error('screen gateway cannot await acknowledgements');
          Promise.resolve(pendingAck).catch(() => {});
          this.#screenGateway.publishScreenCommand(deviceId, envelope);
          if (game) game.reached = true;
          const ack = await pendingAck;
          const refused = refusedByScreen(ack);
          if (refused) return refused;
          if (ack?.ok !== true) {
            throw new Error(ack?.error || ack?.code || 'receiver rejected command');
          }
          outcomeCommandAcknowledged = true;
          receiverAppliedAs = typeof ack.appliedAs === 'string' && ack.appliedAs !== requestedOp ? ack.appliedAs : null;

          const ackMs = this.#clock.now() - ackStart;
          this.#logger.info?.('wake-and-load.load.ws-ack', { deviceId, dispatchId, ackMs, ...(receiverAppliedAs ? { appliedAs: receiverAppliedAs, requestedOp } : {}) });

          result.steps.load = { ok: true, method: 'websocket', ackMs, ...(receiverAppliedAs ? { appliedAs: receiverAppliedAs } : {}) };
          if (receiverAppliedAs) result.appliedAs = receiverAppliedAs;
          wsDelivered = true;
          this.#emitProgress(deviceId, dispatchId, 'load', 'done', { method: 'websocket', ...(receiverAppliedAs ? { appliedAs: receiverAppliedAs } : {}) });
        } catch (err) {
          this.#logger.warn?.('wake-and-load.load.ws-failed', { deviceId, dispatchId, error: err.message });
          wsSkipReason = 'ws-error';
          // What the receiver (or the wait) said, kept: a caller can tell a rejected command from a timeout.
          wsErrorMessage = String(err.message || 'ack-timeout').slice(0, 200);
          result.steps.load = { ok: false, method: 'websocket', wsError: wsErrorMessage };
          if (options.guardAmbience && wsAttempted) {
            result.error = wsErrorMessage;
            result.failedStep = 'load';
            return result;
          }
        }
      } else {
        this.#logger.info?.('wake-and-load.load.ws-skipped', {
          deviceId, dispatchId, reason: wsSkipReason,
        });
      }
    } else if (coldWake) {
      wsSkipReason = 'cold-restart';
    } else if (!hasContentQuery) {
      wsSkipReason = 'no-content';
    } else {
      wsSkipReason = 'no-event-bus';
    }

    // --- Kiosk URL load (primary or fallback) ---
    if (!wsDelivered) {
      // verifyAsync: don't block on the kiosk's currentUrl read. The playback
      // receiver outcome state is the authoritative "user is seeing media"
      // signal — strictly more useful than currentUrl. The verify
      // poll runs in the background and just logs the outcome.
      // Arm before loadURL: the page can parse the URL and publish its applied
      // ack before the device adapter's HTTP call returns.
      const pendingUrlAck = hasAcknowledgedContent
        ? this.#screenGateway?.awaitCommandAck(deviceId, dispatchId, URL_RECEIVER_ACK_TIMEOUT_MS) ?? null
        : null;
      const urlAckPromise = pendingUrlAck
        ? pendingUrlAck.catch((error) => ({ ok: false, error: error?.message ?? String(error) }))
        : null;
      if (options.guardAmbience && !urlAckPromise) {
        result.error = 'Cannot confirm ambience delivery';
        result.failedStep = 'load';
        return result;
      }
      // DeviceContentDispatchService correctly lifts dispatchId out of the
      // content query into execute options. Put it back only at the receiver
      // delivery boundary so URL parsers/adapters can publish the same
      // commandId without contaminating content resolution.
      const receiverContentQuery = hasAcknowledgedContent
        ? { ...contentQuery, ...(options.guardAmbience && contentQuery.queue ? { op: 'play-now' } : {}),
          ...(Array.isArray(contentQuery.range) ? { range: formatDisplayRange(contentQuery.range) } : {}), dispatchId }
        : contentQuery;
      // Show briefly / a camera (RQ-PLAY-11) is a command the page's own
      // handler runs OVER its programme. A page URL cannot carry it (its
      // autoplay parser would turn `camera:<id>` into a plain play the Player
      // cannot render, and drop `brief`), so a cold or unsubscribed screen
      // gets the base page and then the same envelope as a warm one.
      const briefOnly = isCameraRef || (hasContentQuery && isBriefQuery(contentQuery));
      if (stopIfCancelled('load', authorize && await authorize())) return result;
      const loadResult = briefOnly
        ? { ok: false, error: 'brief-needs-websocket' }
        : await device.loadContent(screenPath, receiverContentQuery, { verifyAsync: true });

      if (loadResult.ok) {
        if (game) game.reached = true;
        if (urlAckPromise) {
          const ack = await urlAckPromise;
          const refused = refusedByScreen(ack);
          if (refused) return refused;
          outcomeCommandAcknowledged = ack?.ok === true;
          if (!outcomeCommandAcknowledged && options.guardAmbience) {
            result.error = ack?.error || 'Ambience delivery was not acknowledged';
            result.failedStep = 'load';
            return result;
          }
          if (!outcomeCommandAcknowledged) {
            this.#logger.warn?.('wake-and-load.load.url-ack-missing', {
              deviceId, dispatchId, error: ack?.error,
            });
            // A queued command no one collected in time (the phone): take it back and
            // say not delivered, so it never starts late and no retry sends it twice.
            if (typeof device.cancelPendingContent === 'function' && device.cancelPendingContent(dispatchId)) {
              if (game) game.reached = false;
              this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: 'Not picked up' });
              this.#logger.warn?.('wake-and-load.load.not-picked-up', { deviceId, dispatchId });
              result.error = ack?.ok === false && ack?.error && !/time(?:d )?out/i.test(ack.error) ? ack.error : 'Not picked up';
              result.failedStep = 'load';
              result.notDelivered = true;
              result.totalElapsedMs = this.#clock.now() - startTime;
              return result;
            }
          }
        }
        const isUrlFallback = !!wsSkipReason;
        result.steps.load = {
          ...loadResult,
          ...(isUrlFallback ? { method: 'url-fallback', wsSkipped: wsSkipReason } : {}),
          ...(wsSkipReason === 'ws-error' ? { wsError: wsErrorMessage ?? 'ack-timeout' } : {}),
        };
        this.#emitProgress(deviceId, dispatchId, 'load', 'done');
      } else if (loadResult.final === true) {
        // The adapter says nothing else can reach this device (two phones live and
        // none picked): no page load or socket fallback, the person must choose.
        this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: loadResult.error, code: loadResult.code ?? null });
        this.#logger.warn?.('wake-and-load.load.final-refusal', { deviceId, dispatchId, code: loadResult.code ?? null });
        result.error = loadResult.error;
        if (loadResult.code) result.code = loadResult.code;
        if (Array.isArray(loadResult.installs)) result.installs = loadResult.installs;
        result.failedStep = 'load';
        result.totalElapsedMs = this.#clock.now() - startTime;
        return result;
      } else if (hasContentQuery && /not connected/i.test(String(loadResult.error ?? ''))) {
        // The content adapter itself says no receiver is subscribed (a
        // WebSocket-only screen has no page it could load first): a fallback
        // broadcast would reach no one and then report ok. A press that
        // reached nothing is not delivered (PR-10, RELY.6a). A zero subscriber
        // count ALONE is not this: a cold kiosk screen has none until its page
        // loads, which is exactly what the fallback below does.
        this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: 'Screen not connected' });
        this.#logger.warn?.('wake-and-load.load.no-receiver', {
          deviceId, dispatchId, wsSkipReason, urlError: loadResult.error ?? null,
        });
        result.error = 'Screen not connected';
        result.failedStep = 'load';
        result.totalElapsedMs = this.#clock.now() - startTime;
        return result;
      } else if (options.guardAmbience) {
        result.error = loadResult.error || 'Ambience delivery failed';
        result.failedStep = 'load';
        return result;
      } else if (hasContentQuery) {
        // --- WebSocket Fallback (existing) ---
        // URL load failed but there IS content to deliver. The screen may already
        // be loaded at the base URL (without query params). Send the content
        // command via WebSocket so the screen's useScreenCommands handler can
        // pick it up and trigger playback.
        this.#logger.warn?.('wake-and-load.load.urlFailed-tryingWsFallback', {
          deviceId, dispatchId, error: loadResult.error, contentQuery
        });
        this.#emitProgress(deviceId, dispatchId, 'load', 'retrying', { method: 'websocket' });

        // Ensure the screen has time to load the base URL before sending WS.
        // A brief is the one command that must not be fired into the void, so
        // it waits for a subscriber instead (below).
        if (!briefOnly) await this.#scheduler.wait(3000);

        // Load the base URL first if it hasn't loaded yet
        if (stopIfCancelled('load', authorize && await authorize())) return result;
        const baseLoadResult = await device.loadContent(screenPath, {});
        if (baseLoadResult.ok) {
          this.#logger.info?.('wake-and-load.load.baseUrlLoaded', { deviceId, dispatchId });
        } else if (this.#screenGateway?.screenSubscriberCount(deviceId) === 0) {
          // The base page could not be loaded either (e.g. the kiosk unreachable) and
          // still nothing is subscribed: a fallback broadcast would reach no
          // one and then report ok. Not delivered (PR-10, re-verify 2).
          this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: 'Screen not connected' });
          this.#logger.warn?.('wake-and-load.load.no-receiver', {
            deviceId, dispatchId, urlError: loadResult.error ?? null, baseError: baseLoadResult.error ?? null,
          });
          result.error = 'Screen not connected';
          result.failedStep = 'load';
          result.totalElapsedMs = this.#clock.now() - startTime;
          return result;
        }

        // Give the screen framework time to mount and subscribe to WS
        if (briefOnly) {
          // Show briefly (RQ-PLAY-11) goes out once, over the programme: poll
          // for a real subscriber (bounded, injected clock/scheduler) rather
          // than guess with a fixed wait, and report a miss as a failed load.
          const subscribed = await this.#awaitSubscriber(deviceId);
          if (!subscribed) {
            this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: 'Screen not connected' });
            this.#logger.warn?.('wake-and-load.load.brief-no-subscriber', {
              deviceId, dispatchId, waitedMs: BRIEF_SUBSCRIBE_TIMEOUT_MS,
            });
            result.error = 'Screen not connected';
            result.failedStep = 'load';
            result.totalElapsedMs = this.#clock.now() - startTime;
            return result;
          }
        } else {
          await this.#scheduler.wait(2000);
        }

        // Broadcast content command via CommandEnvelope (targeted to this device).
        // A display goes out as the display command it is.
        const fbDisplay = isDisplayQuery(contentQuery);
        const fbResolved = fbDisplay ? { contentId: contentQuery.display, resolvedKey: 'display' } : resolveContentId(contentQuery);
        if (!fbResolved) {
          this.#logger.warn?.('wake-and-load.load.wsFallback.no-contentId', {
            deviceId, dispatchId, queryKeys: Object.keys(contentQuery),
          });
        } else {
          const { contentId: fbContentId, resolvedKey: fbResolvedKey } = fbResolved;
          const fbOp = isLoadContentQueueOp(contentQuery.op) ? contentQuery.op : 'play-now';
          const fbPassThrough = { ...contentQuery };
          delete fbPassThrough[fbResolvedKey];
          delete fbPassThrough.op;

          // op and contentId are stripped from `options` above; the canonical values
          // here cannot be clobbered by stray query keys.
          // Reuse dispatchId as commandId (same rationale as the WS-first path).
          const fbEnvelope = this.#screenGateway.buildCommand({
            targetDevice: deviceId,
            command: fbDisplay ? 'display' : 'queue',
            commandId: dispatchId,
            params: fbDisplay ? displayParams(fbContentId, contentQuery) : itemActionParams(contentQuery) ?? { ...fbPassThrough, op: fbOp, contentId: fbContentId },
            origin: commandOrigin,
          });
          if (stopIfCancelled('load', authorize && await authorize())) return result;
          const fbRefusal = this.#loadRefusal(deviceId, fbEnvelope);
          if (fbRefusal) return this.#refuseLoad(result, { deviceId, dispatchId, refusal: fbRefusal, startTime });
          this.#screenGateway.publishScreenCommand(deviceId, fbEnvelope);
          if (game) game.reached = true;
          this.#logger.info?.('wake-and-load.load.wsFallbackSent', {
            deviceId, dispatchId, contentId: fbContentId,
          });
          if (urlAckPromise) {
            const ack = await urlAckPromise;
            const refused = refusedByScreen(ack);
            if (refused) return refused;
            outcomeCommandAcknowledged = ack?.ok === true;
            if (outcomeCommandAcknowledged && typeof ack.appliedAs === 'string' && ack.appliedAs !== fbOp) {
              receiverAppliedAs = ack.appliedAs;
              result.appliedAs = receiverAppliedAs;
            }
            if (!outcomeCommandAcknowledged) {
              this.#logger.warn?.('wake-and-load.load.wsFallback-ack-missing', {
                deviceId, dispatchId, error: ack?.error,
              });
              // A device with no content control had no URL path at all, so
              // the WS command was the only delivery: no ack means it reached
              // no one (garage kiosk, 2026-10-31 — reported "delivered" then a
              // 90 s playback timeout). An explicit receiver rejection (ok:false
              // with a code) is a refusal, not a slow ack.
              const noUrlPath = loadResult.error === 'No content control configured';
              const rejected = ack && ack.ok === false && typeof ack.code === 'string';
              if (rejected) {
                const error = ack.error || 'The screen refused the request';
                this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error, code: ack.code });
                result.error = error;
                result.failedStep = 'load';
                result.totalElapsedMs = this.#clock.now() - startTime;
                return result;
              }
              if (briefOnly || noUrlPath) {
                // A brief goes out once; with no handler ack it reached no one.
                this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: 'Screen not connected' });
                result.error = 'Screen not connected';
                result.failedStep = 'load';
                result.totalElapsedMs = this.#clock.now() - startTime;
                return result;
              }
            }
          }
        }

        result.steps.load = {
          ok: true,
          method: 'websocket-fallback',
          urlError: loadResult.error,
          note: 'URL load failed; content delivered via WebSocket command'
        };
        this.#emitProgress(deviceId, dispatchId, 'load', 'done', { method: 'websocket-fallback' });
      } else {
        // No content query — just a plain screen load that failed
        this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: loadResult.error });
        this.#logger.error?.('wake-and-load.load.failed', { deviceId, dispatchId, error: loadResult.error });
        result.error = loadResult.error;
        result.failedStep = 'load';
        result.totalElapsedMs = this.#clock.now() - startTime;
        return result;
      }
    }

    // --- All steps passed ---
    result.ok = true;
    result.canProceed = true;
    result.coldWake = coldWake;
    result.cameraAvailable = cameraAvailable;
    result.totalElapsedMs = this.#clock.now() - startTime;

    this.#logger.info?.('wake-and-load.complete', {
      deviceId, dispatchId, totalElapsedMs: result.totalElapsedMs
    });

    // Arm the receiver-outcome watchdog — non-blocking. A matching command
    // acknowledgement is only receipt/application evidence; the user-facing
    // result waits for a later state from this exact target and owner.
    //
    // `playbackReport` tells the caller whether a playback (or queue) report
    // will follow for this dispatch: 'none' when nothing is watched (a paused
    // load, a screen whose state cannot be observed, nothing concrete to match),
    // so a caller waiting for that report knows not to wait for it.
    // `commandAcknowledged`: a handler on the screen took the command (its ack
    // arrived). Without it a successful load is only a page loaded or a
    // broadcast sent, not evidence that anything accepted the request.
    result.commandAcknowledged = outcomeCommandAcknowledged === true;
    if (result.ok && !isAdopt && isPausedQuery(contentQuery)) {
      this.#logger.info?.('wake-and-load.outcome.unwatched', { deviceId, dispatchId, reason: 'paused' });
      result.playbackReport = 'none';
    } else if (result.ok && !isAdopt) {
      const watched = this.#armReceiverOutcomeWatchdog({
        deviceId, dispatchId, contentQuery, outcomeBaseline, documentId, game,
        commandAcknowledged: outcomeCommandAcknowledged,
        appliedAs: receiverAppliedAs,
        resolvedQueueContentIds,
        deferredQueueContentIds,
        prewarmTimedOut,
        observer,
      });
      result.playbackReport = watched ? 'watched' : 'none';
    }
    // Nothing further will be reported (a picture never plays), so the start is over now.
    if (result.playbackReport === 'none') {
      game?.over();
      this.#emitProgress(deviceId, dispatchId, 'load', 'done', { final: true, ...(receiverAppliedAs ? { appliedAs: receiverAppliedAs } : {}) });
    }

    return result;
  }

  /**
   * Wait (bounded) until something is subscribed to the screen.
   * Uses the injected clock and scheduler. A gateway that cannot count
   * subscribers (null) falls back to the fixed settle the other fallbacks use.
   */
  async #awaitSubscriber(deviceId) {
    const subscribers = () => this.#screenGateway?.screenSubscriberCount(deviceId) ?? null;
    const canCount = subscribers() !== null;
    const liveness = this.#commandHandlerLivenessService;
    if (!canCount && !liveness) {
      await this.#scheduler.wait(5000);
      return true;
    }
    // The raw count includes '*' (wildcard) subscribers — a phone's Media app
    // makes a cold TV look subscribed at once — so a real command handler
    // (fresh liveness for this device) is required as well.
    const ready = () => (!canCount || subscribers() > 0)
      && (!liveness || liveness.isFresh(deviceId));
    const deadline = this.#clock.now() + BRIEF_SUBSCRIBE_TIMEOUT_MS;
    for (;;) {
      if (ready()) return true;
      if (this.#clock.now() >= deadline) return false;
      await this.#scheduler.wait(BRIEF_SUBSCRIBE_POLL_MS);
    }
  }

  /**
   * Emit a wake-progress event for the screen.
   * @private
   */
  /**
   * The capability gate for a load: what the receiver said it takes (its presence frame) against the load about to be
   * sent. null when the load is allowed or the receiver said nothing (an older build: unknown, nothing refused).
   */
  #loadRefusal(deviceId, envelope) {
    const advertised = this.#commandHandlerLivenessService?.capabilitiesOf?.(deviceId) ?? null;
    const verdict = commandAllowed(advertised, envelope);
    return verdict.allowed ? null : verdict;
  }

  /** Why this game is not sent to this screen: what it runs, whether it takes the command, then who may play and when. */
  async #gameRefusal(deviceId, game) {
    return this.#loadRefusal(deviceId, { command: 'display' }) ?? game.refusal();
  }

  /** The paged document a query opens: a display with a place in it, or an id from a source of documents. */
  #documentOf(query) {
    const contentId = isDisplayQuery(query) ? query.display : resolveContentId(query)?.contentId;
    if (!contentId) return null;
    if (isDisplayQuery(query) && (query.page !== undefined || query.range !== undefined)) return contentId;
    try { return this.#isPagedDocument(contentId) === true ? contentId : null; } catch { return null; }
  }

  async #loadBrowserScreen(deviceId, query, { dispatchId, startTime, origin, game }) {
    const documentId = this.#documentOf(query);
    const refusal = game ? await this.#gameRefusal(deviceId, game)
      : documentId ? this.#documentRefusal(deviceId, true) : this.#loadRefusal(deviceId, { command: 'display' });
    if (refusal) return this.#refuseLoad({ ok: false, deviceId, dispatchId, steps: {} }, { deviceId, dispatchId, refusal, startTime });
    return loadOnBrowserScreen({
      sessionControl: this.#sessionControlService, screenGateway: this.#screenGateway, liveness: this.#deviceLivenessService,
      clock: this.#clock, logger: this.#logger, emitProgress: this.#emitProgress.bind(this), emitGameFailed: this.#emitGameFailed.bind(this),
    }, deviceId, query, { dispatchId, startTime, origin, game, documentId });
  }

  #emitGameFailed(deviceId, dispatchId, game, { code, title, detail }) {
    this.#emitProgress(deviceId, dispatchId, 'playback', 'failed', { operation: 'play-now', contentId: game.reportsAs[0], error: title, detail, code });
  }

  /** Why this screen cannot be sent a document: it advertises no reading, or no display. Null when it can, or said nothing. */
  #documentRefusal(deviceId, asDisplay) {
    const advertised = this.#commandHandlerLivenessService?.capabilitiesOf?.(deviceId) ?? null;
    if (!advertised) return null;
    if (!advertised.reading?.length) return { group: 'reading', word: 'any', error: 'This device does not show documents' };
    return asDisplay ? this.#loadRefusal(deviceId, { command: 'display' }) : null;
  }

  #refuseLoad(result, { deviceId, dispatchId, refusal, startTime }) {
    const error = refusal.error ?? `This device does not take ${refusal.group} "${refusal.word}"`;
    const code = refusal.code ?? 'UNSUPPORTED';
    this.#logger.warn?.('wake-and-load.load.refused', { deviceId, dispatchId, code, error, group: refusal.group, word: refusal.word });
    this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error });
    result.steps.load = { ok: false, method: 'websocket', wsError: error, code };
    result.error = error;
    result.code = code;
    result.failedStep = 'load';
    result.totalElapsedMs = this.#clock.now() - startTime;
    return result;
  }

  #emitProgress(deviceId, dispatchId, step, status, extra = {}) {
    this.#screenGateway?.publishProgress({
      deviceId,
      dispatchId,
      step,
      status,
      steps: STEPS,
      ...(this.#dispatchCorrelation.get(dispatchId) || {}),
      ...extra
    });
  }

  /**
   * Watch the exact target's device-state for the outcome of this dispatch.
   *
   * The observation began with the dispatch (#observeScreen): the states the
   * screen reported before arming are replayed, then its current session
   * snapshot is checked, then live states count until the timeout. A page
   * that started playing while the load step was still waiting for its ack
   * is therefore seen (2026-12-09 living room: playing 8.5 s before arming).
   *
   * Play confirms from a `playing` state whose owner advanced past the
   * pre-load snapshot. A content-proven match (item-action, candidate,
   * queue-overlap) needs no command ack: a page loaded from a URL may never
   * send one, but it reports what it plays. The looser fresh-owned-playing
   * basis, Add and Show briefly still need the ack.
   *
   * Before a Play timeout is declared, two more sources are read once: the
   * session snapshot (the data GET /device/:id/session serves) and the play
   * ledger. Either showing the expected content playing confirms, with
   * `matchedBy: 'snapshot' | 'ledger'`. A timeout that stands carries what was
   * last seen from the screen.
   *
   * Non-blocking: the load() response has already been returned to the caller;
   * this runs asynchronously in the background.
   *
   * @private
   */
  #armReceiverOutcomeWatchdog({
    deviceId, dispatchId, contentQuery, outcomeBaseline,
    commandAcknowledged, appliedAs = null, timeoutMs = OUTCOME_TIMEOUT_MS,
    resolvedQueueContentIds = [], prewarmTimedOut = false, observer = null,
    deferredQueueContentIds = null, documentId = null, game = null,
  }) {
    if (!this.#screenGateway?.canObserveDeviceState?.()) return false;

    // Extract content identifiers for watchdog matching. We accept a match
    // against ANY of: prewarmContentId (concrete first playable resolved by
    // prewarm — for container dispatches this is the only id the device will
    // actually report, since Plex child keys are flat and never prefix-match
    // their container), explicit contentId, and the shared CONTENT_ID_KEYS
    // resolution (queue, play, play-next, hymn, …). resolveContentId keeps
    // this in lockstep with the WS-envelope delivery paths, so play-next
    // dispatches are watched too (2026-07-07 bug).
    // Menu/list opens resolve to null and correctly do not arm — a browse
    // action never emits playback.log, so arming would false-timeout.
    //
    // A queue=<program/list> ref (e.g. `office-program`) is never reported by
    // a screen: the screen resolves it through GET /api/v1/queue and reports
    // the concrete item it plays. Arming with the program id alone made every
    // program dispatch a false timeout (2026-09-27..10-03 office morning
    // program). So the play-now confirmation picks a BASIS:
    //   item-action         — the correlated operation is current (unchanged)
    //   resolved-queue      — the current item is one of the queue ids
    //                         resolved through the same queue resolution
    //                         (candidate), or the screen's queue shares items
    //                         with that resolution (queue-overlap — program
    //                         slots like `strategy: rotation` are random per
    //                         resolution, so membership alone can miss)
    //   fresh-owned-playing — nothing concrete could be resolved within the
    //                         prewarm deadline for a queue dispatch (or any
    //                         ref whose prewarm timed out): the first owned
    //                         playing transition AFTER the correlated ack
    //                         with an advanced playback revision vs the
    //                         pre-load snapshot AND a different current item
    //                         (or new session) is this dispatch's playback
    //   requested-id        — a concrete requested id (unchanged)
    let resolvedCandidates = [...new Set([
      contentQuery.prewarmContentId,
      ...resolvedQueueContentIds,
    ].filter(Boolean))];
    const requested = resolveContentId(contentQuery);
    let expectedContentIds = [...new Set([
      ...resolvedCandidates,
      contentQuery.contentId,
      requested?.contentId,
      documentId,
      ...(game?.reportsAs ?? []),
    ].filter(Boolean))];
    if (!expectedContentIds.length) {
      observer?.release();
      return false;
    }
    const expectedContentId = expectedContentIds[0];
    const itemAction = decodeItemAction(contentQuery.itemAction);
    const operation = contentQuery.op === 'add' || appliedAs === 'add' ? 'add' : 'play-now';
    const resultStep = operation === 'add' ? 'queue' : 'playback';
    let resolvedSet = new Set(resolvedCandidates);
    // `unresolved`: nothing concrete could be resolved (prewarm timed out, or
    // a deferred queue resolve came back empty).
    const basisFor = (unresolved) => (game ? 'game' : documentId && operation !== 'add' ? 'document' : itemAction ? 'item-action'
      : resolvedSet.size > 0 ? 'resolved-queue'
        : (requested?.resolvedKey === 'queue' || requested?.resolvedKey === 'play-next' || unresolved) ? 'fresh-owned-playing'
          : 'requested-id');
    let basis = basisFor(prewarmTimedOut);
    // A prewarm skipped before resolving (a source that cannot prepare, e.g.
    // YouTube) leaves the queue unresolved, so the command went out at once.
    // The queue is resolved here only if the screen's report needs it: a
    // playing item (or a queue change) the requested id does not match. A
    // video moved by id is confirmed by that id and never resolved again.
    let deferredState = typeof deferredQueueContentIds === 'function' ? 'pending' : 'none';
    let lastEvaluated = null;
    const resolveDeferred = () => {
      if (deferredState !== 'pending') return;
      deferredState = 'running';
      const began = this.#clock.now();
      Promise.resolve().then(deferredQueueContentIds).then((ids) => (Array.isArray(ids) ? ids : []), () => [])
        .then((ids) => {
          deferredState = 'done';
          if (resolved) return;
          const concrete = ids.filter((id) => typeof id === 'string' && id);
          resolvedCandidates = [...new Set([...resolvedCandidates, ...concrete])];
          resolvedSet = new Set(resolvedCandidates);
          expectedContentIds = [...new Set([...expectedContentIds, ...concrete])];
          basis = basisFor(concrete.length === 0);
          this.#logger.info?.('wake-and-load.playback.queue-resolved', {
            deviceId, dispatchId, basis, resolvedCandidates: resolvedSet.size, ms: this.#clock.now() - began,
          });
          if (lastEvaluated) evaluate(lastEvaluated.payload, { at: lastEvaluated.at, fromScreen: false });
        });
    };
    // Add and Show briefly are told apart from other states only by the ack.
    const needsAck = operation === 'add' || appliedAs === 'brief';

    this.#logger.info?.(`wake-and-load.${resultStep}.armed`, {
      deviceId, dispatchId, operation, basis: operation === 'add' ? 'queue-revision' : basis,
      expectedContentId, requestedContentId: requested?.contentId ?? documentId,
      resolvedCandidates: resolvedSet.size, commandAcknowledged, timeoutMs,
    });

    let resolved = false;
    let timer = null;
    let unsubscribe = null;
    // The last state the screen reported since the dispatch began.
    let lastSeen = null;

    const cleanup = () => {
      resolved = true;
      game?.over();
      timer?.();
      if (unsubscribe) unsubscribe();
    };

    const ownerIdentity = (snapshot) => snapshot?.meta?.playbackOwner ?? null;
    const currentIdentity = (snapshot) => ({
      contentId: snapshot?.currentItem?.contentId ?? null,
      queueItemId: snapshot?.currentItem?.queueItemId ?? null,
    });
    const contentMatches = (incoming) => typeof incoming === 'string' && incoming !== ''
      && expectedContentIds.some((expected) =>
        incoming === expected || incoming.startsWith(`${expected}:`) || expected.startsWith(`${incoming}:`));
    const actionIsCurrent = (snapshot) => !!itemAction
      && snapshot?.queue?.items?.[snapshot.queue.currentIndex]?.itemActionId === itemAction.operationId;

    const confirmFrom = (matchedBy, contentId, snapshot = null) => {
      cleanup();
      this.#logger.info?.('wake-and-load.playback.confirmed', {
        deviceId, dispatchId, contentId: contentId ?? expectedContentId, expectedContentId,
        basis, matchedBy, commandAcknowledged,
      });
      this.#emitProgress(deviceId, dispatchId, 'playback', 'confirmed', {
        operation, matchedBy, contentId: contentId ?? expectedContentId,
        sessionId: snapshot?.sessionId ?? null, ownerId: snapshot?.meta?.ownerId ?? null,
      });
    };

    const evaluate = (payload, { at = this.#clock.now(), fromScreen = true } = {}) => {
      if (resolved || payload?.deviceId !== deviceId) return;
      // `unsure` replays a silent screen's last snapshot: neither a report from
      // the screen nor evidence of the outcome.
      if (payload?.reason === 'unsure') return;
      const snapshot = payload?.snapshot;
      if (fromScreen) {
        lastSeen = {
          reason: payload?.reason ?? null, at,
          state: snapshot?.state ?? null, contentId: snapshot?.currentItem?.contentId ?? null,
        };
      }
      if (needsAck && !commandAcknowledged) return;
      // Show briefly (RQ-PLAY-11): the screen shows it OVER its programme, so
      // the evidence is the published brief, not a new current item.
      if (appliedAs === 'brief') {
        const brief = snapshot?.controls?.brief;
        if (brief && contentMatches(brief.contentId)) {
          cleanup();
          this.#logger.info?.('wake-and-load.playback.confirmed', { deviceId, dispatchId, contentId: expectedContentId, appliedAs: 'brief' });
          this.#emitProgress(deviceId, dispatchId, 'playback', 'confirmed', {
            operation: 'brief', contentId: brief.contentId, sessionId: snapshot.sessionId ?? null, ownerId: snapshot.meta?.ownerId ?? null,
          });
        }
        return;
      }
      // A game has started once the screen shows it, also on its start card. Open before the load it proves
      // nothing, as with a document.
      if (game) {
        const wasOpen = game.isOpen(outcomeBaseline) && snapshot?.sessionId === outcomeBaseline.sessionId;
        if (game.isOpen(snapshot) && (commandAcknowledged || !wasOpen)) confirmFrom('game', snapshot.currentItem.contentId, snapshot);
        return;
      }
      // A document never plays: it has started once the screen reports it open. The document that was
      // open before the load proves nothing, so there the command's answer is needed too.
      if (documentId && operation !== 'add') {
        if (!hasOpenDocument(snapshot)) return;
        lastEvaluated = { payload, at };
        if (!contentMatches(snapshot.currentItem?.contentId)) { resolveDeferred(); return; }
        const wasOpen = hasOpenDocument(outcomeBaseline) && snapshot.sessionId === outcomeBaseline.sessionId
          && contentMatches(outcomeBaseline.currentItem?.contentId);
        if (commandAcknowledged || !wasOpen) confirmFrom('document', snapshot.currentItem.contentId, snapshot);
        return;
      }
      const owner = ownerIdentity(snapshot) ?? (itemAction ? snapshot?.meta?.queueOwner : null);
      if (!snapshot?.sessionId || !snapshot?.meta?.ownerId || !owner?.ownerInstanceId
        || !Number.isInteger(owner.playbackRevision) || !Number.isInteger(owner.queueRevision)) return;

      lastEvaluated = { payload, at };
      let matches = false;
      let matchedBy = null;
      const actionEntries = itemAction ? snapshot.queue?.items?.filter(item => item.itemActionId === itemAction.operationId) ?? [] : [];
      if (operation === 'add') {
        const beforeOwner = ownerIdentity(outcomeBaseline) ?? (itemAction ? outcomeBaseline?.meta?.queueOwner : null);
        const beforeCurrent = currentIdentity(outcomeBaseline);
        const afterCurrent = currentIdentity(snapshot);
        const appended = itemAction ? actionEntries.length > 0 : snapshot.queue?.items?.some((item) => contentMatches(item?.contentId));
        matches = !!outcomeBaseline
          && snapshot.sessionId === outcomeBaseline.sessionId
          && snapshot.meta.ownerId === outcomeBaseline.meta?.ownerId
          && owner.ownerInstanceId === beforeOwner?.ownerInstanceId
          && owner.playbackRevision === beforeOwner?.playbackRevision
          && owner.queueRevision > beforeOwner?.queueRevision
          && afterCurrent.contentId === beforeCurrent.contentId
          && afterCurrent.queueItemId === beforeCurrent.queueItemId
          && appended;
        // Cold Add may register its first idle owner. Correlated held queue
        // state proves insertion, but cannot claim playback started.
        // Background music (meta.background) had no owner or queue either.
        if (itemAction && !beforeOwner && (!beforeCurrent.contentId || outcomeBaseline?.meta?.background === true)) matches = appended && !afterCurrent.contentId
          && ['idle', 'ready'].includes(snapshot.state);
        if (!matches && !appended && owner.queueRevision > (beforeOwner?.queueRevision ?? -1)) resolveDeferred();
      } else {
        const incoming = snapshot.currentItem?.contentId;
        const beforeOwner = ownerIdentity(outcomeBaseline);
        const ownerAdvanced = !beforeOwner
          || snapshot.sessionId !== outcomeBaseline?.sessionId
          || owner.ownerInstanceId !== beforeOwner.ownerInstanceId
          || owner.playbackRevision > beforeOwner.playbackRevision;
        if (snapshot.state === 'playing' && ownerAdvanced) {
          if (basis === 'item-action') {
            if (actionIsCurrent(snapshot)) matchedBy = 'item-action';
          } else if (contentMatches(incoming)) {
            matchedBy = 'candidate';
          } else if (basis === 'resolved-queue') {
            const queueIds = (snapshot.queue?.items ?? []).map((item) => item?.contentId).filter(Boolean);
            if (incoming && queueIds.includes(incoming) && queueIds.some((id) => resolvedSet.has(id))) {
              matchedBy = 'queue-overlap';
            }
          } else if (basis === 'fresh-owned-playing') {
            // Player bumps playbackRevision on play/toggle/pause too, so a
            // person resuming the baseline item looks "advanced". Require a
            // different current item or a new session as well.
            const before = currentIdentity(outcomeBaseline);
            const after = currentIdentity(snapshot);
            const differentItem = after.contentId !== before.contentId || after.queueItemId !== before.queueItemId;
            if (differentItem || snapshot.sessionId !== outcomeBaseline?.sessionId) {
              matchedBy = 'fresh-owned-playing';
            }
          }
        }
        // Any fresh playing state would pass fresh-owned-playing: only the
        // ack ties it to this dispatch.
        if (matchedBy && !commandAcknowledged && !CONTENT_PROVEN.has(matchedBy)) matchedBy = null;
        if (!matchedBy && snapshot.state === 'playing' && ownerAdvanced) resolveDeferred();
        matches = !!matchedBy;
      }

      if (matches) {
        cleanup();
        // An item-action is proven by its operation id, not by content: the screen
        // resolves a collection itself, so a different item is normal for a
        // shuffle. Say so when it happens; a bare /play pick of a saved query
        // (2026-12-06) confirmed with no trace of the difference.
        if (operation !== 'add' && matchedBy === 'item-action' && snapshot.currentItem?.contentId && !contentMatches(snapshot.currentItem.contentId)) {
          this.#logger.warn?.('wake-and-load.playback.content-mismatch', {
            deviceId, dispatchId, contentId: snapshot.currentItem.contentId, expectedContentId,
            requestedContentId: requested?.contentId ?? null, matchedBy,
          });
        }
        this.#logger.info?.(`wake-and-load.${resultStep}.confirmed`, {
          deviceId, dispatchId,
          contentId: operation === 'add' ? expectedContentId : snapshot.currentItem?.contentId ?? expectedContentId,
          expectedContentId,
          ...(operation === 'add' ? {} : { basis, matchedBy, commandAcknowledged }),
        });
        this.#emitProgress(deviceId, dispatchId, resultStep, 'confirmed', {
          operation,
          contentId: operation === 'add' ? expectedContentId : snapshot.currentItem?.contentId ?? expectedContentId,
          sessionId: snapshot.sessionId,
          ownerId: snapshot.meta.ownerId,
          ownerInstanceId: owner.ownerInstanceId,
          playbackRevision: owner.playbackRevision,
          queueRevision: owner.queueRevision,
          ...(operation === 'add' ? { queueLength: snapshot.queue.items.length,
            ...(itemAction ? { ordinal: snapshot.queue.items.findIndex(item => item.itemActionId === itemAction.operationId) + 1, count: actionEntries.length } : {}) }
            : (itemAction ? { count: actionEntries.length } : {})),
        });
      }
    };

    // The screen may have said already that the game did not start.
    game?.onFailed((failure) => {
      if (resolved) return;
      cleanup();
      this.#emitGameFailed(deviceId, dispatchId, game, failure);
    });
    if (resolved) {
      observer?.release();
      return true;
    }

    // Take over the subscription opened when the dispatch began, and replay
    // what the screen reported before now; without one, subscribe here.
    const claimed = observer?.claim((payload) => evaluate(payload)) ?? null;
    if (claimed) {
      unsubscribe = claimed.unsubscribe;
      for (const { payload, at } of claimed.seen) evaluate(payload, { at });
    } else {
      unsubscribe = this.#screenGateway.subscribeDeviceState(deviceId, (payload) => evaluate(payload));
    }
    // The screen's current session state: a start whose states all came
    // before arming (or arrived through another path) is already here.
    if (!resolved) {
      const current = this.#deviceLivenessService?.getLastSnapshot?.(deviceId) ?? null;
      if (current?.snapshot && current.online !== false) {
        evaluate({ deviceId, snapshot: current.snapshot, reason: 'session-snapshot' }, { fromScreen: false });
      }
    }
    if (resolved) return true;
    game?.onSlow((words) => this.#emitProgress(deviceId, dispatchId, 'playback', 'running', words));

    timer = this.#scheduler.after(timeoutMs, () => {
      if (resolved) return;
      const live = this.#deviceLivenessService?.getLastSnapshot?.(deviceId) ?? null;
      const liveSnapshot = live?.online === false ? null : live?.snapshot ?? null;
      const ledgerContentIds = this.#readScreenNowPlaying(deviceId);

      // Second sources of truth for Play: the session snapshot, then the ledger.
      if (operation !== 'add' && appliedAs !== 'brief') {
        if (liveSnapshot?.state === 'playing'
          && (actionIsCurrent(liveSnapshot) || contentMatches(liveSnapshot.currentItem?.contentId))) {
          confirmFrom('snapshot', liveSnapshot.currentItem?.contentId ?? null, liveSnapshot);
          return;
        }
        const ledgerMatch = ledgerContentIds.find(contentMatches);
        if (ledgerMatch) {
          confirmFrom('ledger', ledgerMatch);
          return;
        }
      }

      cleanup();
      const snapshotState = !live ? null : live.online === false ? 'offline' : live.snapshot?.state ?? null;
      const lastScreen = {
        screenReported: !!lastSeen,
        lastScreenEvent: lastSeen?.reason ?? null,
        lastScreenEventAt: lastSeen ? new Date(lastSeen.at).toISOString() : null,
        lastScreenState: lastSeen?.state ?? null,
        lastScreenContentId: lastSeen?.contentId ?? null,
        // The page ran this dispatch: it acked it, or reported state since it began.
        pageStarted: commandAcknowledged || !!lastSeen,
        snapshotState,
        snapshotContentId: live?.snapshot?.currentItem?.contentId ?? null,
        ledgerContentIds: ledgerContentIds.slice(0, 5),
      };
      const reason = snapshotState === 'offline' ? 'the screen went offline'
        : !lastSeen ? 'the screen reported nothing after the start'
          : lastSeen.state === 'playing' && lastSeen.contentId ? `the screen is playing ${lastSeen.contentId}`
            : `the screen last reported ${lastSeen.state ?? 'no state'}`;
      this.#logger.warn?.(`wake-and-load.${resultStep}.timeout`, {
        deviceId, dispatchId, expectedContentId, requestedContentId: requested?.contentId ?? null, timeoutMs,
        basis: operation === 'add' ? 'queue-revision' : basis,
        resolvedCandidates: resolvedSet.size, commandAcknowledged, reason, ...lastScreen,
      });
      this.#emitProgress(deviceId, dispatchId, resultStep, 'timeout', {
        operation, expectedContentId, timeoutMs, reason, lastScreen,
      });
    });
    return true;
  }

  /**
   * `{ startItem, currentItem }` when a hub speaker's repeated move evidently
   * never landed: the speaker, online, reports a TRACK other than the move's
   * start item, in a report newer than the first load plus MOVE_RETRY_SETTLE_MS.
   * Else null, and the retry keeps the first load's answer. Only hub speakers:
   * a screen's ok comes before its outcome is verified, so its report can lag.
   *
   * A track is told apart from the speaker's fallbacks the way HubFleetBridge
   * publishes them: while the hub does not know the track id, currentItem is
   * the playlist ref (`plex:<container>`) or a lane ref (`playback-hub:<lane>`).
   * Neither is a queue entry; a known track is one of the published queue's
   * `plex:<id>` entries. Both sides are read with hubPlayableContentId, so a
   * bare `617794` and `plex:617794` are the same item.
   */
  #moveLandedElsewhere(deviceId, query, loaded) {
    let device = null;
    try { device = this.#deviceService?.get?.(deviceId) ?? null; } catch { device = null; }
    if (!device || !this.#hubSpeakerLoad?.owns?.(deviceId, device)) return null;
    const intent = normalizeCastIntent(query);
    const startItem = hubPlayableContentId(intent.start);
    if (!startItem) return null;
    let live = null;
    try { live = this.#deviceLivenessService?.getLastSnapshot?.(deviceId) ?? null; } catch { live = null; }
    if (!live || live.online === false) return null;
    const seenAt = Date.parse(live.lastSeenAt);
    if (!Number.isFinite(seenAt) || !Number.isFinite(loaded?.at) || seenAt < loaded.at + MOVE_RETRY_SETTLE_MS) return null;
    const currentItem = hubPlayableContentId(live.snapshot?.currentItem?.contentId);
    if (!currentItem || currentItem === startItem) return null;
    if (currentItem === hubPlayableContentId(intent.contentId)) return null;
    const items = Array.isArray(live.snapshot?.queue?.items) ? live.snapshot.queue.items : [];
    if (!items.some((item) => hubPlayableContentId(item?.contentId) === currentItem)) return null;
    return { startItem, currentItem };
  }

  /** Content ids the play ledger holds as playing on the screen now (never throws). */
  #readScreenNowPlaying(deviceId) {
    if (!this.#screenNowPlaying) return [];
    try {
      const ids = this.#screenNowPlaying(deviceId);
      return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : [];
    } catch (error) {
      this.#logger.warn?.('wake-and-load.ledger-read-failed', { deviceId, error: error?.message ?? String(error) });
      return [];
    }
  }

  /** Tries the level again until the device takes it. The load goes on meanwhile; a newer load or a cancel ends this. */
  async #setVolumeWhenReady(device, deviceId, dispatchId, level, isCancelled) {
    this.#volumeRetries.set(deviceId, dispatchId);
    for (let attempt = 1; attempt <= VOLUME_RETRIES; attempt += 1) {
      await this.#scheduler.wait(VOLUME_RETRY_MS);
      if (this.#volumeRetries.get(deviceId) !== dispatchId || isCancelled?.()) return;
      const done = await Promise.resolve().then(() => device.setVolume(level)).catch(error => ({ ok: false, error: error.message }));
      if (done?.ok) {
        this.#logger.info?.('wake-and-load.volume.late', { deviceId, dispatchId, level, attempt });
        break;
      }
      if (attempt === VOLUME_RETRIES) this.#logger.warn?.('wake-and-load.volume.never-ready', { deviceId, dispatchId, level, error: done?.error ?? null });
    }
    if (this.#volumeRetries.get(deviceId) === dispatchId) this.#volumeRetries.delete(deviceId);
  }
}

export default WakeAndLoadService;
