/**
 * Writes the resolved list for the current and the next meeting into
 * `plans/occ-<date>.yml`, so screens keep reading plain list files. A file is
 * rewritten only when its own content changed, and its revision moves only
 * then; a held file is never rewritten. Under the series flag each open,
 * uncancelled bonus meeting up to the next meeting has its own list too
 * (`plans/occ-<date>[-<n>].yml`, Phase 9).
 */
import { sha256Text } from '#system/utils/sha256.mjs';
import { addDays, currentOccurrence, meetingDatesFrom, rolloverDate } from '../../portable/occurrences.mjs';
import { personPresent } from '../../portable/presence.mjs';
import { resolveTable } from '../../portable/resolveTable.mjs';
import { writtenItemAction } from '../domain/programContract.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { HeldStateReader } from './heldHistory.mjs';
import { programCalendar } from '../../portable/meetingDay.mjs';

const MAX_RESOLVED_DATES = 520;
const NEXT_DATES_LOOKAHEAD = 60;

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

/**
 * The written list for one resolved column. Pure apart from the directory lookup.
 * `previous` is the file currently on disk for that date, if any.
 */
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
 * minute. A failure is cached too, so one outage is reported once.
 * `fresh` is false for a cached answer.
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
    entry = { result: null, error, at: now.getTime() };
  }
  cache?.set(contentId, entry);
  return { ...entry, fresh: true };
}

/**
 * The ordered inputs each `next` row walks: { sequences, failed }. A source
 * that cannot be read gives an empty sequence and its row id in `failed`;
 * callers then keep what is written rather than rewrite from an empty sequence.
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
    sequences[rowId] = [];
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

/* ---------- writer ---------- */

export class OccurrenceWriter {
  // Rows already reported written without their action (once per series, date and row).
  #strippedReported = new Set();

  /** `seriesColumns`: the open columns as the series files have them (Phase 8), or none. */
  /** `heldState`: where held values are read from (HeldStateReader; the legacy held history by default). */
  constructor({ store, directory, sequenceSource, clock = () => new Date(), logger = console, seriesColumns = null, heldState = null }) {
    if (!store || typeof directory?.resolve !== 'function' || typeof sequenceSource?.sequence !== 'function') {
      throw new Error('OccurrenceWriter requires a store, a people directory and a sequence source');
    }
    this.store = store;
    this.directory = directory;
    this.sequenceSource = sequenceSource;
    this.clock = clock;
    this.logger = logger;
    this.seriesColumns = seriesColumns;
    this.heldState = heldState ?? new HeldStateReader({ store, logger });
    this.sequenceCache = new Map();
  }

  /** Sequences for a program's `next` rows, from a one-minute cache shared by every caller. */
  loadSequences({ program, seriesId }) {
    return loadSequences({
      program,
      sequenceSource: this.sequenceSource,
      logger: this.logger,
      seriesId,
      cache: this.sequenceCache,
      now: this.clock(),
    });
  }

  /**
   * Resolve and write the current and next meeting's lists. Callers hold the series lane.
   * @returns {Promise<{ current: object, written: string[] } | null>} null for a series without a program
   */
  async writeOpen({ householdId, seriesId, now = this.clock() }) {
    const ids = { householdId, seriesId };
    const series = await this.store.readSeries(ids);
    if (series?.document.schema !== 'agenda-series/v2') {
      return null;
    }
    const programFile = await this.store.readProgram(ids);
    if (!programFile) {
      return null;
    }
    const program = programFile.document;
    // A day change not yet written to series.yml: the program's day is the series' day.
    const calendar = programCalendar(series.document.calendar, program);
    const current = currentOccurrence({ now, calendar, occurrences: program.occurrences });
    const next = followingDate({ calendar, date: current.date, occurrences: program.occurrences });
    const heldState = await this.heldState.read({
      householdId,
      seriesId,
      occurrences: program.occurrences,
      rows: program.rows,
    });
    const through = next ?? current.date;
    const dates = openDates({ calendar, lastHeldDate: heldState.lastHeldDate, current: current.date, through });
    const { sequences, failed } = await this.loadSequences({ program, seriesId });
    // Bonus meetings that have not rolled over, through the next meeting.
    const bonuses = { from: rolloverDate({ now, calendar }), through };
    const table = await this.openColumns({
      ids, program, held: heldState.held, sequences, bonuses,
      columns: resolveTable({ program, dates, held: heldState.held, played: heldState.played, sequences, history: heldState.history }),
    });

    const written = [];
    const due = [current.date, next].filter(Boolean).map((date) => table.find((entry) => !entry.bonus && entry.date === date));
    for (const column of [...due, ...table.filter((entry) => entry.bonus)]) {
      if (!column || column.skipped) {
        continue;
      }
      const kept = await this.keepFailedRows({ ids, column, failed });
      if (await this.writeColumn({ ids, series: series.document, program, column: kept })) {
        written.push(column.occurrenceId ?? column.date);
      }
    }
    return { current, written };
  }

  /** The open bonus meetings (SeriesColumns.openBonuses); none without the series files. */
  async openBonuses(ids) {
    return this.seriesColumns ? this.seriesColumns.openBonuses(ids) : [];
  }

  /** Open columns as the series files have them under the series flag (with the bonuses in `bonuses`); else as given. */
  async openColumns({ ids, program, columns, held, sequences, bonuses = null }) {
    if (!this.seriesColumns) return columns;
    return this.seriesColumns.overlay({ ids, program, columns, held, sequences, bonuses });
  }

  /**
   * A row whose content source failed keeps the item already written for the
   * date; with none written it plays nothing, never a guess from an empty
   * sequence. Every other row is written as resolved.
   */
  async keepFailedRows({ ids, column, failed }) {
    if (!failed.length) {
      return column;
    }
    const previous = await this.readPrevious({ ids, column });
    const writtenItems = new Map();
    for (const section of previous?.list.sections || []) {
      for (const entry of section.items) {
        writtenItems.set(entry.uid, entry);
      }
    }
    const rows = column.rows.map((resolved) => {
      if (!failed.includes(resolved.rowId)) {
        return resolved;
      }
      const written = writtenItems.get(resolved.rowId);
      if (written) {
        const { uid, title, label, active, ...fields } = written;
        return { ...resolved, item: fields, state: active ? 'on' : 'off', source: 'kept' };
      }
      const { input, ...rest } = resolved.item;
      return { ...resolved, item: rest };
    });
    return { ...column, rows };
  }

  /** The list on disk for a column's meeting; a file broken by hand counts as none and is rewritten. */
  async readPrevious({ ids, column }) {
    const { date, sequence } = columnOccurrence(ids.seriesId, column);
    try {
      const existing = await this.store.readOccurrence({ ...ids, date, sequence });
      return existing?.document ?? null;
    } catch (error) {
      if (error.code !== 'invalid_document') {
        throw error;
      }
      this.logger.warn?.('agenda.plan.external_write', { seriesId: ids.seriesId, date, file: 'list', broken: true });
      return null;
    }
  }

  async writeColumn({ ids, series, program, column }) {
    const previous = await this.readPrevious({ ids, column });
    if (previous?.status === 'held') {
      return false;
    }
    const plan = await buildWrittenPlan({ series, program, column, previous, directory: this.directory, logger: this.logger, reported: this.#strippedReported });
    const handEdited = previous && contentDigest(previous) !== previous.written_from.digest;
    if (handEdited) {
      this.logger.warn?.('agenda.plan.external_write', { seriesId: ids.seriesId, date: column.date, file: 'list' });
    }
    if (previous && !handEdited && previous.written_from.digest === plan.written_from.digest) {
      return false;
    }
    await this.store.writeOccurrence({ ...ids, plan });
    this.logger.info?.('agenda.occurrence.written', {
      seriesId: ids.seriesId,
      date: column.date,
      ...(column.occurrenceId ? { occurrenceId: column.occurrenceId } : {}),
      revision: plan.revision,
      programRevision: program.revision,
    });
    return true;
  }
}
