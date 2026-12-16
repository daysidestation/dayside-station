/**
 * The list each meeting shows, computed on read (Phase 10): the open dates
 * resolved from the series files (the program projection, SeriesProgramView,
 * and the date files, SeriesColumns) after the held state of the closed date
 * files, and a closed held date's list from what it froze. Nothing is
 * written: the lists keep their interchange shape (`agenda-plan/v2`, plan id
 * `occ-<date>[-<n>]`) for the screens, the launch and the close.
 *
 * `read` answers any date: an open one as it resolves now (a passed one not
 * closed yet included), a closed held one as a preview of what it froze, a
 * skipped or lapsed one with none. `waiting` is true while a row's content
 * source is failing and the date's week since its rollover has not passed:
 * the close waits rather than freeze a row that played nothing.
 */
import { sha256Text } from '#system/utils/sha256.mjs';
import { addDays, currentOccurrence, meetingDatesFrom, rolloverDate } from '../../portable/occurrences.mjs';
import { personPresent } from '../../portable/presence.mjs';
import { resolveTable } from '../../portable/resolveTable.mjs';
import { writtenItemAction } from '../domain/programContract.mjs';
import { OccurrenceId } from '../domain/ids.mjs';

const MAX_RESOLVED_DATES = 520;
const NEXT_DATES_LOOKAHEAD = 60;

/** An Android row's content id, as its input spelled it: `android:<package>[/<activity>]`. */
function androidContentId(android) {
  if (typeof android?.package !== 'string' || !android.package) return null;
  return `android:${android.package}${android.activity ? `/${android.activity}` : ''}`;
}

/* ---------- digest ---------- */

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    const present = keys.filter((key) => value[key] !== undefined);
    return Object.fromEntries(present.map((key) => [key, canonical(value[key])]));
  }
  return value;
}

/** sha256 of the canonical JSON of what a screen sees in a written list. */
export function contentDigest(plan) {
  const content = {
    title: plan.title,
    participants: plan.participants,
    list: plan.list,
    activity_settings: plan.activity_settings,
  };
  const json = JSON.stringify(canonical(content));
  return `sha256:${sha256Text(json)}`;
}

/* ---------- building one list ---------- */

function writtenItem(program, resolved, stripped = []) {
  // A date's own item (Phase 8: a one-off from its date file) carries its title.
  const row = program.rows[resolved.rowId] ?? { title: resolved.title, label: resolved.label };
  const item = { uid: resolved.rowId, title: row.title };
  if (row.label) {
    item.label = row.label;
  }
  Object.assign(item, resolved.item);
  // An action with nothing to act on makes the list unreadable: an off item of the
  // series on a bonus meeting (Phase 9) keeps no value, so it keeps no action either.
  if (item.action != null && !item.input) {
    delete item.action;
    if (resolved.state === 'on') {
      stripped.push(resolved.rowId);
    }
  }
  item.active = resolved.state === 'on';
  return item;
}

function writtenList({ series, program, column, stripped = [] }) {
  // In the column's order, each in its section; a hidden item is not on the list at all.
  const shown = column.rows.filter((resolved) => !resolved.hidden);
  const sections = program.sections.map((section) => {
    const own = new Set(section.rows);
    const items = shown
      .filter((resolved) => own.has(resolved.rowId) || (!program.rows[resolved.rowId] && resolved.section === section.uid))
      .map((resolved) => writtenItem(program, resolved, stripped));
    const written = { uid: section.uid };
    if (section.title) {
      written.title = section.title;
    }
    written.items = items;
    return written;
  });
  const list = { title: series.title };
  if (program.metadata) {
    list.metadata = structuredClone(program.metadata);
  }
  list.sections = sections;
  return list;
}

async function displayFor({ directory, householdId, entry }) {
  if (!entry.person) {
    return { name: entry.name || 'Guest', avatar: null };
  }
  const resolved = await directory.resolve({ householdId, person: entry.person });
  if (resolved?.display?.name) {
    return { name: resolved.display.name, avatar: resolved.display.avatar ?? null };
  }
  return { name: entry.person.id, avatar: null };
}

async function writtenParticipants({ program, date, directory, householdId }) {
  const participants = [];
  for (const entry of program.people) {
    if (!personPresent(entry, date)) {
      continue;
    }
    const participant = { id: entry.id };
    if (entry.person) {
      participant.person = { kind: entry.person.kind, id: entry.person.id };
    } else {
      participant.anonymous = true;
    }
    participant.display = await displayFor({ directory, householdId, entry });
    participants.push(participant);
  }
  return participants;
}

/** Settings of rows that play on the date and still perform the action their setup expects. */
function writtenSettings({ program, list, participants }) {
  const present = new Set(participants.map((participant) => participant.id));
  const items = new Map(list.sections.flatMap((section) => section.items.map((item) => [item.uid, item])));
  const settings = {};
  for (const [rowId, item] of items) {
    const setup = program.rows[rowId]?.setup;
    if (!setup || !item.active || writtenItemAction(item) !== setup.action) {
      continue;
    }
    const copy = structuredClone(setup);
    if (copy.participants?.mode === 'explicit') {
      copy.participants.ids = copy.participants.ids.filter((id) => present.has(id));
    }
    settings[rowId] = copy;
  }
  return settings;
}

/** The meeting a column is: a bonus names its own; else the program's date. */
export function columnOccurrence(seriesId, column) {
  return column.occurrenceId ? OccurrenceId.parse(column.occurrenceId) : OccurrenceId.of(seriesId, column.date);
}

export async function buildWrittenPlan({ series, program, column, previous, directory, logger = null, reported = null }) {
  const householdId = program.household_id;
  const stripped = [];
  const list = writtenList({ series, program, column, stripped });
  // An on row that plays nothing is expected to show as unplayable, not to be silently changed. Said once per
  // series, date and row (`reported`, the writer's): every job pass builds the list again.
  const seriesId = program.series_id ?? series.series_id ?? null;
  const fresh = stripped.filter((rowId) => !reported?.has(`${seriesId}|${column.occurrenceId ?? column.date}|${rowId}`));
  if (fresh.length) {
    for (const rowId of fresh) reported?.add(`${seriesId}|${column.occurrenceId ?? column.date}|${rowId}`);
    logger?.warn?.('agenda.occurrence.action_without_value', { seriesId, date: column.date, occurrenceId: column.occurrenceId ?? null, rows: fresh });
  }
  const participants = await writtenParticipants({ program, date: column.date, directory, householdId });
  const plan = {
    schema: 'agenda-plan/v2',
    plan_id: columnOccurrence(program.series_id, column).legacyPlanId(),
    series_id: program.series_id,
    household_id: householdId,
    meeting_on: column.date,
    revision: 1,
    status: 'open',
    written_from: { program_revision: program.revision, digest: '' },
    title: series.title,
    participants,
    list,
    activity_settings: writtenSettings({ program, list, participants }),
  };
  const digest = contentDigest(plan);
  plan.written_from.digest = digest;
  if (previous) {
    const same = previous.written_from?.digest === digest;
    plan.revision = same ? previous.revision : previous.revision + 1;
  }
  return plan;
}

/**
 * The rows whose content source failed and that have nothing to play: named on
 * the list document (`sequence_unavailable`), so the menu shows them disabled
 * rather than leave them out. Not a row field: a row's `playable` is the content
 * catalog's play-action modifier, and the row fields are the catalog's.
 */
function sequenceUnavailable(list, failed) {
  if (!failed?.length) return [];
  return list.sections.flatMap((section) => section.items)
    .filter((item) => failed.includes(item.uid) && item.active && item.action == null && !item.input)
    .map((item) => item.uid);
}

/* ---------- which dates ---------- */

/**
 * Consecutive meeting dates from the one after the last held meeting (or
 * from `current` when nothing is held yet) through `through`. After a change
 * of meeting day, never before `calendar.since`: the new day's dates before
 * it were never meetings, so they neither play nor move a rule along.
 */
export function openDates({ calendar, lastHeldDate, current, through }) {
  const after = lastHeldDate ? addDays(lastHeldDate, 1) : current;
  const from = calendar.since && calendar.since > after ? calendar.since : after;
  const dates = [];
  for (const date of meetingDatesFrom({ calendar, from, count: MAX_RESOLVED_DATES })) {
    if (date > through) {
      break;
    }
    dates.push(date);
  }
  return dates;
}

/** The first meeting after `date` that is not skipped. */
export function followingDate({ calendar, date, occurrences = {} }) {
  const candidates = meetingDatesFrom({ calendar, from: addDays(date, 1), count: NEXT_DATES_LOOKAHEAD });
  return candidates.find((candidate) => !occurrences[candidate]?.skipped) ?? null;
}

const SEQUENCE_TTL_MS = 60 * 1000;

/**
 * A sequence from the source, or from `cache` when asked for in the last
 * minute. A failure is cached too, so one outage is reported once; it keeps
 * the last sequence the source gave (`lastGood`), so a row goes on playing
 * what it played before the outage. `fresh` is false for a cached answer.
 */
async function cachedSequence({ sequenceSource, contentId, cache, now }) {
  const hit = cache?.get(contentId);
  if (hit && now.getTime() - hit.at < SEQUENCE_TTL_MS) {
    return { ...hit, fresh: false };
  }
  let entry;
  try {
    entry = { result: await sequenceSource.sequence({ contentId }), error: null, at: now.getTime() };
  } catch (error) {
    entry = { result: null, error, at: now.getTime(), lastGood: hit?.result ?? hit?.lastGood ?? null };
  }
  cache?.set(contentId, entry);
  return { ...entry, fresh: true };
}

/**
 * The ordered inputs each `next` row walks: { sequences, failed }. A source
 * that cannot be read puts its row id in `failed` (a passed date waits to
 * close) and gives the last sequence it gave in this process, so the row plays
 * what it played before; with none, an empty one, and the list names the row
 * in `sequence_unavailable` (shown disabled), never silently drops it.
 */
export async function loadSequences({ program, sequenceSource, logger, seriesId = null, cache = null, now }) {
  const sequences = {};
  const failed = [];
  let reported = null;
  for (const [rowId, row] of Object.entries(program.rows)) {
    if (row.rule?.kind !== 'next') {
      continue;
    }
    const answer = await cachedSequence({ sequenceSource, contentId: row.rule.within, cache, now: now ?? new Date() });
    if (!answer.error) {
      sequences[rowId] = answer.result.ids;
      continue;
    }
    sequences[rowId] = answer.lastGood?.ids ?? [];
    failed.push(rowId);
    if (answer.fresh && !reported) {
      reported = answer.error;
    }
  }
  if (reported) {
    logger.warn?.('agenda.program.sequence_unavailable', { seriesId, rowIds: failed, code: reported.code ?? null });
  }
  return { sequences, failed };
}

/* ---------- the lists, on read ---------- */

const SOURCE_WAIT_DAYS = 7;
const PROGRAM_SERIES = 'agenda-series/v2';

/** The participants a closed date froze, in the list's shape (named people only). */
function frozenParticipants(record) {
  return (record?.participants ?? []).flatMap((entry, index) => {
    const at = entry.ref.indexOf(':');
    if (at < 1) return [];
    const person = { kind: entry.ref.slice(0, at), id: entry.ref.slice(at + 1) };
    return [{ id: `${person.kind}-${person.id}`.replace(/[^A-Za-z0-9_.-]/g, '-') || `entry-${index + 1}`, person, display: entry.display ?? { name: person.id, avatar: null } }];
  });
}

export class OccurrenceLists {
  // Rows already reported resolved without their action (once per series, date and row).
  #strippedReported = new Set();

  /**
   * `store`: the program shape (SeriesProgramView); `occurrences`: the date
   * files; `seriesColumns`: the open dates as the series files have them;
   * `heldState`: the held state of the closed date files (HeldStateReader);
   * `listCodec`: the content catalog's embedded-list codec, which reads each
   * list the way a screen reads a stored one (the written list's file was
   * read through it; an authored `action: 'Open'` becomes `open: true`).
   */
  constructor({ store, directory, sequenceSource, occurrences, seriesColumns, heldState, listCodec = null, clock = () => new Date(), logger = console }) {
    if (!store?.readProgram || typeof directory?.resolve !== 'function' || typeof sequenceSource?.sequence !== 'function'
      || typeof occurrences?.get !== 'function' || !seriesColumns?.overlay || typeof heldState?.read !== 'function') {
      throw new Error('OccurrenceLists requires the program view, a people directory, a sequence source, the date files, the series columns and the held state');
    }
    Object.assign(this, { store, directory, sequenceSource, occurrences, seriesColumns, heldState, listCodec, clock, logger });
    this.sequenceCache = new Map();
  }

  /**
   * What a list row plays (its content id, such as `video:1` or `app:x`): the
   * authored `input`, or the content id the list codec moved under its action.
   */
  contentIdOf(item) {
    if (!item) return null;
    // The codec's normalized row names its content under its one action (an app as `open`).
    const found = item.input
      || item.play?.contentId || item.list?.contentId || item.queue?.contentId || item.display?.contentId || item.launch?.contentId
      || (typeof item.open === 'string' ? `app:${item.open}` : null)
      || androidContentId(item.android);
    return typeof found === 'string' && found ? found : null;
  }

  /** Sequences for a program's `next` rows, from a one-minute cache shared by every caller. */
  loadSequences({ program, seriesId }) {
    return loadSequences({ program, sequenceSource: this.sequenceSource, logger: this.logger, seriesId, cache: this.sequenceCache, now: this.clock() });
  }

  /** `{series, program}` of a program series, or null. */
  async source(ids) {
    const series = (await this.store.readSeries(ids))?.document;
    if (series?.schema !== PROGRAM_SERIES) return null;
    const program = (await this.store.readProgram(ids))?.document;
    return program ? { series, program } : null;
  }

  /** The v2 series document (SeriesProgramView.readSeries): `{document, etag}` or null. */
  readSeries(ids) {
    return this.store.readSeries(ids);
  }

  /** The open bonus meetings (SeriesColumns.openBonuses). */
  openBonuses(ids) {
    return this.seriesColumns.openBonuses(ids);
  }

  /**
   * The open columns from the first date after the last held one through
   * `through` (from the current meeting when nothing is held yet), with the
   * bonus meetings `bonusesFrom` on: `{table, failed, heldState, current}`.
   */
  async openTable({ ids, series, program, through, bonusesFrom = null, now, start = null }) {
    const calendar = series.calendar;
    const current = currentOccurrence({ now, calendar, occurrences: program.occurrences });
    const heldState = await this.heldState.read({ ...ids, occurrences: program.occurrences, rows: program.rows });
    // A passed date not yet closed (`start`, before the current meeting) still has its list, for its closing.
    const first = start && start < current.date ? start : current.date;
    const dates = openDates({ calendar, lastHeldDate: heldState.lastHeldDate, current: first, through });
    const { sequences, failed } = await this.loadSequences({ program, seriesId: ids.seriesId });
    // Every open bonus since the last held meeting takes its turn before the dates after it.
    // (A further meeting on a held meeting's day, asked for by date, is one of them.)
    const sinceHeld = heldState.lastHeldDate ? addDays(heldState.lastHeldDate, 1) : first;
    const floor = start && start < sinceHeld ? start : sinceHeld;
    const bonuses = { from: bonusesFrom ?? floor, through };
    const columns = resolveTable({ program, dates, held: heldState.held, played: heldState.played, sequences, history: heldState.history });
    const table = await this.seriesColumns.overlay({ ids, program, columns, held: heldState.held, sequences, bonuses });
    return { table, failed, heldState, current };
  }

  async plan({ series, program, column, status = 'open', failed = [] }) {
    const plan = await buildWrittenPlan({ series, program, column, previous: null, directory: this.directory, logger: this.logger, reported: this.#strippedReported });
    const unavailable = sequenceUnavailable(plan.list, failed);
    if (unavailable.length) plan.sequence_unavailable = unavailable;
    if (this.listCodec) {
      // Validated, normalized and validated again, as a stored list was read.
      this.listCodec.validateEmbeddedList(plan.list);
      plan.list = this.listCodec.normalizeEmbeddedList(plan.list);
      this.listCodec.validateEmbeddedList(plan.list);
    }
    return { ...plan, status };
  }

  /**
   * The current and the next meeting's lists, and each open bonus's through
   * the next meeting, as the job used to write them: `{current, lists: [{occurrenceId, date, document}]}`;
   * null for a series without a program.
   */
  async openLists(ids, now = this.clock()) {
    const found = await this.source(ids);
    if (!found) return null;
    const { series, program } = found;
    const current = currentOccurrence({ now, calendar: series.calendar, occurrences: program.occurrences });
    const next = followingDate({ calendar: series.calendar, date: current.date, occurrences: program.occurrences });
    const through = next ?? current.date;
    const { table, failed } = await this.openTable({ ids, series, program, through, bonusesFrom: rolloverDate({ now, calendar: series.calendar }), now });
    const due = [current.date, next].filter(Boolean).map((date) => table.find((entry) => !entry.bonus && entry.date === date));
    const lists = [];
    for (const column of [...due, ...table.filter((entry) => entry.bonus)]) {
      if (!column || column.skipped) continue;
      const document = await this.plan({ series, program, column, failed });
      lists.push({ occurrenceId: columnOccurrence(ids.seriesId, column).toString(), date: column.date, document });
    }
    return { current, lists };
  }

  /**
   * One meeting's list: `{document, failed, waiting}`, or null when it has
   * none (no program, skipped, lapsed, or not a meeting).
   */
  async read({ householdId, seriesId, date, sequence = 0, now = this.clock() }) {
    const ids = { householdId, seriesId };
    const found = await this.source(ids);
    if (!found) return null;
    const { series, program } = found;
    const occurrenceId = OccurrenceId.of(seriesId, date, sequence);
    const stored = await this.occurrences.get({ householdId, occurrenceId });
    if (stored.isClosed) {
      if (stored.status !== 'held') return null;
      return { document: await this.closedList({ series, program, occurrence: stored }), failed: [], waiting: false };
    }
    const { table, failed } = await this.openTable({ ids, series, program, through: date, bonusesFrom: null, now, start: date });
    // A bonus is found by its id (a bonus on a day with no regular meeting has sequence 0), else the date's meeting.
    const column = table.find((entry) => entry.bonus && entry.occurrenceId === occurrenceId.toString())
      ?? (sequence ? undefined : table.find((entry) => !entry.bonus && entry.date === date));
    if (!column || column.skipped) return null;
    const document = await this.plan({ series, program, column, failed });
    const playsFailed = failed.filter((rowId) => column.rows.some((row) => row.rowId === rowId && row.state === 'on'));
    const waitedEnough = rolloverDate({ now, calendar: series.calendar }) >= addDays(date, 1 + SOURCE_WAIT_DAYS);
    return { document, failed: playsFailed, waiting: playsFailed.length > 0 && !waitedEnough };
  }

  /** A closed held date's list, as a preview of what it froze. */
  async closedList({ series, program, occurrence }) {
    const record = occurrence.held;
    const rows = (record?.items ?? []).map((entry) => {
      const programRow = program.rows?.[entry.itemId];
      const { input, ...item } = programRow?.item ?? {};
      if (entry.value !== undefined && entry.value !== null) item.input = entry.value;
      const resolved = { rowId: entry.itemId, state: item.input ? 'on' : 'off', item, source: 'held', flags: [] };
      if (!programRow) Object.assign(resolved, { title: entry.title, ...(entry.label ? { label: entry.label } : {}), section: program.sections?.[0]?.uid });
      return resolved;
    });
    const column = {
      date: occurrence.id.date,
      ...(occurrence.id.sequence ? { occurrenceId: occurrence.id.toString(), bonus: true } : {}),
      rows,
    };
    const plan = await this.plan({ series, program, column, status: 'held' });
    plan.participants = frozenParticipants(record);
    plan.activity_settings = {};
    return plan;
  }

  /** A list by its plan id within a series (`occ-<date>[-<n>]`): `{document}` or null. */
  async readPlanInSeries({ householdId, seriesId, planId }) {
    const occurrence = OccurrenceId.tryParse(planId, { seriesId });
    if (!occurrence || occurrence.seriesId !== seriesId) return null;
    const found = await this.read({ householdId, seriesId, date: occurrence.date, sequence: occurrence.sequence });
    return found ? { document: found.document } : null;
  }

  /** A list by its household-wide plan id: series-qualified (`<series>.occ-<date>`), or bare when one series has it. */
  async readPlan({ householdId, planId }) {
    const qualified = OccurrenceId.tryParse(planId);
    if (qualified) return this.readPlanInSeries({ householdId, seriesId: qualified.seriesId, planId: qualified.legacyPlanId() });
    let found = null;
    for (const seriesId of await this.store.listSeriesIds({ householdId })) {
      const plan = await this.readPlanInSeries({ householdId, seriesId, planId });
      if (plan && found) return null;
      if (plan) found = plan;
    }
    return found;
  }

  /** The closed held meeting dates of a series (bonuses left out), oldest first. */
  async heldDates({ householdId, seriesId }) {
    const closed = typeof this.occurrences.listClosed === 'function'
      ? await this.occurrences.listClosed({ householdId, seriesId, invalid: [] })
      : [];
    return closed
      .filter((occurrence) => occurrence.status === 'held' && occurrence.origin !== 'extra')
      .map((occurrence) => occurrence.id.date)
      .sort();
  }

  /** Every list a screen could fall back to, oldest first: the held meetings', then the open ones'. `[{date, document}]`. */
  async listOccurrences(ids) {
    const found = await this.source(ids);
    if (!found) return [];
    const entries = [];
    for (const date of await this.heldDates(ids)) {
      const stored = await this.occurrences.get({ householdId: ids.householdId, occurrenceId: OccurrenceId.of(ids.seriesId, date) });
      entries.push({ date, document: await this.closedList({ ...found, occurrence: stored }) });
    }
    const open = await this.openLists(ids);
    for (const entry of open?.lists ?? []) {
      if (entry.document.plan_id === OccurrenceId.of(ids.seriesId, entry.date).legacyPlanId()) entries.push({ date: entry.date, document: entry.document });
    }
    return entries;
  }
}
