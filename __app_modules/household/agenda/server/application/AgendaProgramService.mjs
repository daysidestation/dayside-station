/**
 * Applies planner commands to a series program, under the series write lane:
 *
 *   1. freeze every written list whose meeting has passed (status: held);
 *   2. note a program file edited outside the service, and continue from it;
 *   3. apply each command once per op id; refuse one without stopping the batch;
 *   4. report a cell value replaced from another device;
 *   5. write the program (+1 revision per batch) and one journal line per command;
 *   6. rewrite the current and next lists.
 *
 * Also serves the planner's table (held columns from their files, open
 * columns resolved from the program) and undo from the journal. Reads take no
 * lane and write nothing: only keepCurrent (the job) and commands settle a
 * meeting-day change or hold passed meetings.
 */
import { mergeJournal } from './dateChangeEntries.mjs';
import { UnplayableInputs } from './UnplayableInputs.mjs';
import { sha256Text } from '#system/utils/sha256.mjs';
import { currentOccurrence, meetingDatesFrom, addDays, rolloverDate, localDate } from '../../portable/occurrences.mjs';
import {
  meetingDayChange, moveProgramDates, openFromDate, programCalendar,
} from '../../portable/meetingDay.mjs';
import { applyCommand, undoCheck } from '../../portable/programCommands.mjs';
import { resolveTable } from '../../portable/resolveTable.mjs';
import { rowState } from '../../portable/presence.mjs';
import { validateProgram } from '../domain/programContract.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { HeldStateReader, withHeldMeeting } from './heldHistory.mjs';
import { buildWrittenPlan, openDates } from './OccurrenceWriter.mjs';
import { plannerSeriesRefusal } from './SeriesProgramView.mjs';

const HELD_COLUMNS_BEFORE = 2;
/**
 * program.applied_ops keeps the op ids of the last 90 days. It is saved in the
 * same atomic write as the change, so a retry after a crash never applies an
 * op twice; older ids are trimmed on every save.
 */
const APPLIED_OPS_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
// A missed meeting waits this long past its rollover for a failing content source.
const SOURCE_WAIT_DAYS = 7;
const OPEN_COLUMNS_AFTER = 6;
// Lists of meetings moved to another day are set aside here, as skipped ones go to `_skipped`.
const RESCHEDULED_FOLDER = '_rescheduled';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

/** An undo refused because later edits built on the row or its place; names the row and date. */
function undoConflict(command) {
  const changes = command.expect.changes || (command.expect.path ? [command.expect] : []);
  const placements = command.expect.placements || [];
  const rowPath = changes.find(({ path }) => path[0] === 'rows');
  const row = placements[0]?.row ?? rowPath?.path[1] ?? null;
  const date = changes.flatMap(({ path }) => path).find((key) => /^\d{4}-\d\d-\d\d$/.test(key)) ?? null;
  const error = fail('undo_conflict', 'That change has been built on since; undo the later changes first');
  return Object.assign(error, { row, date, undoes: command.undoes });
}

/** The op ids to save with the program: the batch's, plus those of the last 90 days. */
function recordOps({ appliedOps, opIds, revision, now }) {
  const cutoff = now.getTime() - APPLIED_OPS_DAYS * DAY_MS;
  const kept = {};
  for (const [opId, entry] of Object.entries(appliedOps)) {
    if (Date.parse(entry.at) >= cutoff) {
      kept[opId] = entry;
    }
  }
  for (const opId of opIds) {
    kept[opId] = { at: now.toISOString(), revision };
  }
  return kept;
}

/** Whether history holds a meeting after `after` (or any, when null) and before `before`. */
function heldBetween(history, after, before) {
  return Object.keys(history.held).some((date) => (after === null || date > after) && date < before);
}

/** history.held entry for a written list: each row's item is the row itself. */
function historyEntry(document) {
  const rows = {};
  for (const section of document.list.sections) {
    for (const item of section.items) {
      rows[item.uid] = item.uid;
    }
  }
  return { plan_id: document.plan_id, rows };
}

function digestOf(value) {
  const json = JSON.stringify(value ?? null);
  return `sha256:${sha256Text(json)}`;
}

function commandTarget(command) {
  const target = {};
  const row = command.row ?? command.rowId ?? command.first;
  if (row !== undefined) {
    target.row = row;
  }
  if (command.second !== undefined) {
    target.second = command.second;
  }
  if (command.date !== undefined) {
    target.date = command.date;
  }
  if (command.person?.kind && command.person?.id) {
    target.person = { kind: command.person.kind, id: command.person.id };
  }
  if (command.undoes !== undefined) {
    target.undoes = command.undoes;
  }
  return target;
}

/** The value another device stored, when it is neither what this editor saw nor what it sends. */
function replacedValue(program, command) {
  if (command.type !== 'set-cell' || !Object.hasOwn(command, 'prev')) {
    return undefined;
  }
  const storedInput = program.rows[command.row]?.cells?.[command.date]?.input ?? null;
  const shownInput = command.prev?.input ?? null;
  const sentInput = command.value?.input ?? null;
  if (storedInput === null || storedInput === shownInput || storedInput === sentInput) {
    return undefined;
  }
  return storedInput;
}

/**
 * A held row's state. A closed date file keeps the value an item played, not
 * whether an item that played nothing was off or on with nothing to play. It
 * reads on with no value, as the legacy history reads an on item with no
 * input, for a row that plays nothing by design (a `repeat` row with no input);
 * a row that otherwise plays a value, or that the program has off that date,
 * reads off.
 */
function heldRowState(program, rowId, column, item) {
  if (!column.frozen) {
    return item.active === false ? 'off' : 'on';
  }
  if (item.input !== undefined) {
    return 'on';
  }
  const row = program.rows?.[rowId];
  if (!row || rowState(row, column.date) === 'off') {
    return 'off';
  }
  const playsNothing = (row.rule?.kind ?? 'repeat') === 'repeat' && (row.item?.input === undefined || row.item?.input === null || row.item?.input === '');
  return playsNothing ? 'on' : 'off';
}

function heldRows(program, column) {
  const order = program.sections.flatMap((section) => section.rows);
  const rows = [];
  for (const rowId of order) {
    const item = column.items[rowId];
    if (!item) {
      continue;
    }
    const copy = { ...item };
    delete copy.uid;
    delete copy.active;
    // A closed date file freezes what an item showed and played, not its action: the row's own is shown.
    const action = program.rows?.[rowId]?.item?.action;
    if (column.frozen && copy.action === undefined && typeof action === 'string' && action) {
      copy.action = action;
    }
    rows.push({ rowId, state: heldRowState(program, rowId, column, item), item: copy, source: 'held', flags: [] });
  }
  // A bonus meeting's own items (one-offs) are no planner rows: shown after them, as they were added.
  if (column.bonus) {
    const own = new Set(order);
    for (const [rowId, item] of Object.entries(column.items)) {
      if (own.has(rowId)) continue;
      const { uid, active, title, label, ...copy } = item;
      rows.push({ rowId, oneOff: true, title: title ?? '', ...(label ? { label } : {}), state: copy.input === undefined ? 'off' : 'on', item: copy, source: 'held', flags: [] });
    }
  }
  return rows;
}

/** Each bonus column after the columns that met on or before its day. */
function withBonusColumns(columns, bonuses) {
  const placed = [...columns];
  for (const bonus of bonuses) {
    const at = placed.findIndex((column) => (column.heldOn ?? column.date) > bonus.heldOn);
    placed.splice(at < 0 ? placed.length : at, 0, bonus);
  }
  return placed;
}

/** The inputs of the rows that play on the open dates shown, for the playability check. */
function shownInputs(columns) {
  return columns
    .flatMap((column) => column.rows)
    .filter((row) => row.state === 'on')
    .map((row) => row.item?.input);
}

/**
 * The table with `cannot_play` on each open cell whose input is in
 * `unplayable`, as resolveTable would set it. Pure; held dates are untouched.
 */
function withUnplayable(table, unplayable) {
  if (!unplayable.size) {
    return table;
  }
  const flag = (row) => {
    if (!unplayable.has(row.item?.input) || row.flags?.includes('cannot_play')) {
      return row;
    }
    return { ...row, flags: [...(row.flags || []), 'cannot_play'] };
  };
  const columns = table.columns.map((column) => (column.held ? column : { ...column, rows: column.rows.map(flag) }));
  return { ...table, columns };
}

/**
 * Guest entries of `after` that are new, or that gained presence: a date not
 * in their `on` list before, standing (no `on`) where they had a list, or
 * back on a date they were away.
 */
function gainedGuests(beforePeople = [], afterPeople = []) {
  const gained = [];
  for (const entry of afterPeople || []) {
    if (entry?.person?.kind !== 'guest') {
      continue;
    }
    const prior = (beforePeople || []).find((old) => old?.person?.kind === 'guest' && old.person.id === entry.person.id);
    if (!prior) {
      gained.push(entry);
    } else if (prior.on) {
      const had = new Set(prior.on);
      if (!entry.on || entry.on.some((date) => !had.has(date))) {
        gained.push(entry);
      }
    } else if (!entry.on) {
      const stillAway = new Set(entry.away || []);
      if ((prior.away || []).some((date) => !stillAway.has(date))) {
        gained.push(entry);
      }
    }
  }
  return gained;
}

/**
 * The series ETag the admin API sends with `series.yml` (the series
 * repository's: the sha256 of the file's bytes, quoted), from the store's digest.
 */
function seriesEtag(digest) {
  if (typeof digest !== 'string' || !digest.startsWith('sha256:')) {
    return null;
  }
  return `"${digest.slice('sha256:'.length)}"`;
}

/**
 * The table's dates. After a change of meeting day (`calendar.since`), the
 * calendar's dates before `since` on the new day were never meetings: those
 * columns are the held and skipped meetings of that time instead.
 */
function datesBeforeSince({ dates, since, held, occurrences }) {
  if (!since || dates[0] >= since) {
    return dates;
  }
  const first = dates[0];
  const skipped = Object.keys(occurrences).filter((date) => occurrences[date]?.skipped);
  const past = [...held, ...skipped].filter((date) => date >= first && date < since);
  const later = dates.filter((date) => date >= since);
  return [...new Set([...past, ...later])].sort();
}

export class AgendaProgramService {
  /**
   * `seriesRepository` writes `series.yml` (its `mutateSeries` checks the
   * series ETag); only changing the meeting day needs it.
   */
  constructor({
    store, writer, clock = () => new Date(), logger = console, playability = null, after = null,
    seriesRepository = null, heldComparison = null, occurrenceComparison = null, syncSeries = null,
    materializer = () => 'legacy', dateChanges = null, heldState = null, planner = () => 'program', itemIds = null,
  }) {
    if (!store || typeof writer?.writeOpen !== 'function') {
      throw new Error('AgendaProgramService requires a store and an occurrence writer');
    }
    this.store = store;
    this.writer = writer;
    this.clock = clock;
    this.logger = logger;
    this.unplayable = new UnplayableInputs({ playability, clock, logger, after });
    this.seriesRepository = seriesRepository;
    // Phase 8 cutover: the series files follow each program edit (only under the series flag).
    this.syncSeries = syncSeries;
    this.materializer = materializer;
    // Phase 10: under `planner: series` the series files are the source; the program is read from them and never written.
    this.planner = planner;
    // `(ids) → {rowId: itemId}`: the series item each planner row is, for the planner's series commands (Phase 10).
    this.itemIds = itemIds;
    // Where held values, held columns and cursors are read from (the `held_reads` setting, Phase 9).
    this.heldState = heldState ?? writer.heldState ?? new HeldStateReader({ store, logger });
    // A date's own changes (series commands), listed beside the planner's in "Changes this week".
    this.dateChanges = dateChanges;
    // The dual write's check (CompareHeldValues): the closed occurrences against what this service holds.
    this.heldComparison = heldComparison;
    // The side-by-side check (Phase 8, CompareOccurrences): open dates resolved again through the series model.
    this.occurrenceComparison = occurrenceComparison;
    // `series|date|revision` of written lists already compared for a screen
    this.menuCompared = new Set();
  }

  /**
   * Compare open columns with the series model; never fails or slows the read
   * beyond the in-memory resolve. Returns the comparison, or null.
   */
  compareOpen(ids, { series, program, columns, held, sequences }) {
    if (!this.occurrenceComparison || !columns.length) {
      return null;
    }
    return this.occurrenceComparison.comparePlanner({ ...ids, series, program, columns, held, sequences });
  }

  /**
   * The screen side of the side-by-side check: the written list a screen was
   * served (`date`, at list `revision`), read as stored, against the series
   * model's resolution of its date. Once per list revision; read only, and a
   * failure is only logged.
   */
  async compareMenu(ids, { date, revision }) {
    if (!this.occurrenceComparison || typeof date !== 'string') {
      return;
    }
    const key = `${ids.householdId}|${ids.seriesId}|${date}|${revision}`;
    if (this.menuCompared.has(key)) {
      return;
    }
    this.menuCompared.add(key);
    try {
      const plan = (await this.store.readOccurrence({ ...ids, date }))?.document;
      if (!plan) {
        return;
      }
      let comparison = null;
      await this.readTable({ ids, from: date, count: 1, onCompared: (result) => { comparison = result; } });
      const compared = comparison?.byDate?.get(date);
      if (compared) {
        this.occurrenceComparison.compareWritten({ ...ids, plan, aggregate: comparison.series, compared });
      }
    } catch (error) {
      this.logger.warn?.('agenda.occurrence.compare_failed', { seriesId: ids.seriesId, surface: 'menu', code: error.code ?? null, message: error.message });
    }
  }

  /** Compare held values and held dates with the closed occurrences; a failure is logged and never fails the read. */
  async compareHeld(ids, state) {
    if (!this.heldComparison) {
      return;
    }
    try {
      await this.heldComparison.execute({ ...ids, legacy: state.played ?? state.held, legacyHeldDates: state.columns.map((column) => column.date) });
    } catch (error) {
      this.logger.warn?.('agenda.held.compare_failed', {
        seriesId: ids.seriesId,
        code: error.code ?? null,
        field: error.field ?? null,
        message: error.message,
      });
    }
  }

  /**
   * The held state as the `held_reads` setting reads it, after the dual-write
   * check, which always compares the legacy history with the closed date files.
   */
  async readHeld(ids, program) {
    const occurrences = program.occurrences;
    const rows = program.rows;
    const legacy = await this.heldState.legacy({ ...ids, occurrences, rows });
    await this.compareHeld(ids, legacy);
    return this.heldState.mode() === 'closed' ? this.heldState.read({ ...ids, occurrences, rows }) : legacy;
  }

  /* ---------- reading ---------- */

  /**
   * The series and its program. A meeting-day change whose program was saved
   * but whose `series.yml` was not is read with the program's day; with
   * `settle` (callers holding the series lane) `series.yml` is finished too.
   */
  async loadSeries(ids, { settle = false } = {}) {
    const series = await this.store.readSeries(ids);
    if (!series) {
      throw fail('not_found', 'Series not found');
    }
    if (series.document.schema !== 'agenda-series/v2') {
      throw fail('series_not_migrated', 'This series still uses weekly plans');
    }
    const program = await this.store.readProgram(ids);
    if (!program) {
      throw fail('not_found', 'Program not found');
    }
    const calendar = programCalendar(series.document.calendar, program.document);
    if (calendar === series.document.calendar) {
      return { series: series.document, program: program.document, seriesDigest: series.digest };
    }
    if (!settle) {
      return { series: { ...series.document, calendar }, program: program.document, seriesDigest: series.digest };
    }
    const finished = await this.finishDayChange(ids, series.document, calendar);
    return { series: finished.document, program: program.document, seriesDigest: finished.digest };
  }

  /** Write the program's meeting day into `series.yml`. Callers hold the series lane. */
  async finishDayChange(ids, series, calendar) {
    const document = {
      ...series,
      calendar,
      revision: series.revision + 1,
      updated_at: this.clock().toISOString(),
    };
    await this.store.writeSeries({ ...ids, document });
    this.logger.warn?.('agenda.series.meeting_day_finished', {
      seriesId: ids.seriesId,
      from: series.calendar.meeting_day,
      to: calendar.meeting_day,
      since: calendar.since,
    });
    return this.store.readSeries(ids);
  }

  currentFor(series, program, now) {
    return currentOccurrence({ now, calendar: series.calendar, occurrences: program.occurrences });
  }

  /**
   * The meeting screens offer now, read only: { series, program, current, skipped, alsoToday }.
   * `skipped` is the date of a skipped meeting the current one stands in for, else null.
   * `current` is a bonus meeting's (`occurrenceId`, `bonus: true`) while it is the next to meet;
   * `alsoToday` lists further meetings (bonuses) on the day of the one shown.
   */
  async currentMeeting(ids) {
    const { series, program } = await this.loadSeries(ids);
    const now = this.clock();
    const current = this.currentFor(series, program, now);
    const bonuses = await this.openBonuses(ids, now);
    const bonus = bonuses.find((entry) => entry.heldOn < current.heldOn) ?? null;
    const shown = bonus
      ? { date: bonus.date, heldOn: bonus.heldOn, isToday: bonus.heldOn === localDate({ now, timezone: series.calendar.timezone }), occurrenceId: bonus.occurrenceId, bonus: true }
      : current;
    // A further meeting the same day as the one shown (a bonus): the screens offer it beside it.
    const alsoToday = bonuses.filter((entry) => entry.heldOn === shown.heldOn && entry.occurrenceId !== shown.occurrenceId);
    if (bonus) return { series, program, current: shown, skipped: null, alsoToday };
    const unskipped = this.dateIgnoringSkips(series, program, now);
    const skipped = unskipped < current.date ? unskipped : null;
    return { series, program, current, skipped, alsoToday };
  }

  /** Whether a bonus meeting can be added: the series flag, and held reads from the closed date files. */
  bonusMeetings() {
    return this.materializer() === 'series' && this.heldState?.mode?.() === 'closed';
  }

  /**
   * The bonus meetings (Phase 9) the screens may offer: open, not cancelled,
   * not rolled over, in the order they meet. One is the screens' meeting while
   * it meets before the program's current one; on the day of a meeting the
   * day's own meeting comes first, and the bonus is offered beside it.
   */
  async openBonuses(ids, now) {
    if (typeof this.writer.openBonuses !== 'function') return [];
    const bonuses = await this.writer.openBonuses(ids);
    return bonuses.filter((bonus) => !bonus.skipped && bonus.closesAt > now);
  }

  /**
   * Hold the meetings that have passed and write the current and next lists,
   * under the series lane. Only the job calls it (at boot, at each rollover,
   * and when a screen asks for a missing list), and a meeting-day change after it is saved.
   */
  async keepCurrent(ids) {
    return this.store.withSeriesLane(ids, async () => {
      const now = this.clock();
      const { series, program } = await this.loadSeries(ids, { settle: true });
      const current = this.currentFor(series, program, now);
      const held = await this.freezeElapsed({ ids, series, program, now, currentDate: current.date });
      const result = await this.writer.writeOpen({ ...ids, now });
      return { current, held, written: result?.written ?? [] };
    });
  }

  /* ---------- freezing ---------- */

  /**
   * Mark every open list whose meeting is before the current one as held, once.
   * A skipped meeting is never held: its list stays open (so un-skipping it
   * before its date restores it) and is moved aside once its date has passed.
   */
  async freezeElapsed({ ids, series, program, now, currentDate }) {
    const occurrences = program.occurrences || {};
    const all = await this.store.listOccurrences(ids);
    // A passed meeting's list broken by hand is set aside once, so it is reported once.
    for (const entry of all.filter((candidate) => candidate.broken && candidate.date < currentDate)) {
      await this.store.moveOccurrenceAside({ ...ids, date: entry.date, folder: '_broken' });
      this.logger.warn?.('agenda.plan.external_write', {
        seriesId: ids.seriesId,
        date: entry.date,
        file: 'list',
        movedTo: 'plans/_broken',
      });
    }
    const lists = all.filter((entry) => entry.document);
    const passedDate = this.dateIgnoringSkips(series, program, now);
    for (const { document } of lists) {
      const date = document.meeting_on;
      if (document.status === 'open' && occurrences[date]?.skipped && date < passedDate) {
        await this.store.moveOccurrenceAside({ ...ids, date });
        this.logger.info?.('agenda.occurrence.skipped', { seriesId: ids.seriesId, date });
      }
    }

    // A held list missing from history (a crash between the two writes) is put back.
    const history = await this.store.readHistory(ids);
    const missingFromHistory = lists.filter(({ document }) => {
      const date = document.meeting_on;
      return document.status === 'held' && !occurrences[date]?.skipped && !history.held[date];
    });
    for (const { document } of missingFromHistory) {
      history.held[document.meeting_on] = historyEntry(document);
      this.logger.warn?.('agenda.occurrence.history_repaired', {
        seriesId: ids.seriesId,
        date: document.meeting_on,
      });
    }
    if (missingFromHistory.length) {
      await this.store.writeHistory({ ...ids, history });
    }

    // A list already in history but still open (a crash between the two writes) is finished.
    for (const { document } of lists) {
      const date = document.meeting_on;
      if (document.status === 'open' && date < currentDate && history.held[date]) {
        await this.store.writeOccurrence({ ...ids, plan: { ...document, status: 'held' } });
      }
    }

    // Passed meetings are held strictly in order. A meeting with no list is
    // filled from the program; if that cannot be done yet, nothing after it is
    // held, so a later list never moves history past a meeting still missing.
    const openLists = new Map();
    for (const { document } of lists) {
      if (document.status === 'open' && !occurrences[document.meeting_on]?.skipped) {
        openLists.set(document.meeting_on, document);
      }
    }
    const done = [];
    // The held state is read once and carried forward meeting by meeting; it
    // is read again only when an already-held meeting lies inside the run.
    let state = null;
    for (const date of this.passedMeetings({ series, program, history, openLists, currentDate })) {
      const open = openLists.get(date);
      let plan = open ? { ...open, status: 'held' } : null;
      if (!plan) {
        if (!state || heldBetween(history, state.lastHeldDate, date)) {
          state = await this.heldState.read({ ...ids, occurrences, rows: program.rows, before: date });
        }
        plan = await this.resolveMissed({ ids, series, program, date, now, state });
      }
      if (!plan) {
        break;
      }
      await this.holdPlan({ ids, history, plan, backfilled: !open });
      if (state) {
        state = withHeldMeeting(state, { date, plan, rows: history.held[date].rows, programRows: program.rows });
      }
      done.push(date);
    }
    return done;
  }

  /**
   * Passed, unskipped meeting dates not yet in history, oldest first, from the
   * first meeting this planner wrote: its first held list, or its first open
   * list. Meetings before that (such as weeks of moved-over history) are left alone.
   */
  passedMeetings({ series, program, history, openLists, currentDate }) {
    const occurrences = program.occurrences || {};
    const written = Object.entries(history.held)
      .filter(([, entry]) => OccurrenceId.tryParse(entry.plan_id, { seriesId: program.series_id }) !== null)
      .map(([date]) => date);
    const starts = [...written, ...openLists.keys()].sort();
    if (!starts.length) {
      return [];
    }
    const through = addDays(currentDate, -1);
    const dates = openDates({ calendar: series.calendar, lastHeldDate: null, current: starts[0], through });
    return dates.filter((date) => !occurrences[date]?.skipped && !history.held[date]);
  }

  /** A held list joins history first, then its file; a filled-in meeting is written first, then history. */
  async holdPlan({ ids, history, plan, backfilled }) {
    const date = plan.meeting_on;
    if (backfilled) {
      await this.store.writeOccurrence({ ...ids, plan });
    }
    history.held[date] = historyEntry(plan);
    await this.store.writeHistory({ ...ids, history });
    if (!backfilled) {
      await this.store.writeOccurrence({ ...ids, plan });
    }
    const event = backfilled ? 'agenda.occurrence.backfilled' : 'agenda.occurrence.held';
    this.logger.info?.(event, { seriesId: ids.seriesId, date, revision: plan.revision });
  }

  /**
   * The held list for a meeting that passed without one (nobody opened the
   * planner, or a content source was down), resolved from what was held
   * before it. While a content source is unavailable it waits (null: try
   * again later) for up to a week past the meeting's rollover; after that the
   * failing rows are written with nothing played, like the writer does, and
   * the meeting is held so later ones can move on.
   *
   * It uses the program as it is now, not as it was on that date: rows,
   * rules and cells edited since then are what the filled-in meeting shows.
   * Edits to a passed date are refused, so its own cells are as they were.
   */
  async resolveMissed({ ids, series, program, date, now, state }) {
    const { plan, waiting, failed } = await this.missedPlan({ ids, series, program, date, now, state });
    if (waiting) {
      return null;
    }
    if (failed.length) {
      this.logger.warn?.('agenda.occurrence.held_without_source', { seriesId: ids.seriesId, date, rowIds: failed });
    }
    return plan;
  }

  /**
   * The held list resolveMissed writes for `date`, read only: `waiting` is true
   * while a failing source is still inside its week (the job holds nothing yet),
   * and `failed` names the rows whose source failed (written with nothing played).
   */
  async missedPlan({ ids, series, program, date, now, state }) {
    const calendar = series.calendar;
    const { sequences, failed } = await this.writer.loadSequences({ program, seriesId: ids.seriesId });
    const waitedEnough = rolloverDate({ now, calendar }) >= addDays(date, 1 + SOURCE_WAIT_DAYS);
    const dates = openDates({ calendar, lastHeldDate: state.lastHeldDate, current: date, through: date });
    const table = await this.openColumns({
      ids, program, held: state.held, sequences,
      columns: resolveTable({ program, dates, held: state.held, played: state.played, sequences, history: state.history }),
    });
    let column = table.find((entry) => entry.date === date);
    if (failed.length) {
      column = await this.writer.keepFailedRows({ ids, column, failed });
    }
    const directory = this.writer.directory;
    const plan = await buildWrittenPlan({ series, program, column, previous: null, directory });
    return { plan: { ...plan, status: 'held' }, waiting: failed.length > 0 && !waitedEnough, failed };
  }

  /** The current meeting as if nothing were skipped: dates before it have passed. */
  dateIgnoringSkips(series, program, now) {
    return openFromDate({ now, calendar: series.calendar, occurrences: program.occurrences || {} });
  }

  /* ---------- commands ---------- */

  /** Under `planner: series` the planner's program commands (and their undo) are refused: it sends series commands. */
  refuseOnSeries(kind) {
    if (this.planner() === 'series') throw plannerSeriesRefusal(kind);
  }

  async applyCommands({ householdId, seriesId, commands, actor = null, device = null }) {
    this.refuseOnSeries();
    return this.applyBatch({ householdId, seriesId, commands, actor, device, allowRestore: false });
  }

  /**
   * Undo writes back the value a command replaced, as a new op named by the
   * caller (`undoOpId`). Repeating the same undo op is harmless; undoing the
   * undo is a redo.
   */
  async undo({ householdId, seriesId, opId, undoOpId, actor = null, device = null }) {
    this.refuseOnSeries('undo');
    if (typeof undoOpId !== 'string' || !undoOpId) {
      throw fail('invalid_request', 'The undo needs its own op id');
    }
    const entry = await this.store.readJournalEntry({ householdId, seriesId, opId });
    if (!entry) {
      throw fail('not_found', 'Nothing to undo');
    }
    const command = { op_id: undoOpId, type: 'restore', undoes: opId, expect: entry.after, ...entry.before };
    return this.applyBatch({ householdId, seriesId, commands: [command], actor, device, allowRestore: true });
  }

  async applyBatch({ householdId, seriesId, commands, actor, device, allowRestore }) {
    const ids = { householdId, seriesId };
    if (!Array.isArray(commands)) {
      throw fail('invalid_request', 'Commands must be a list');
    }
    return this.store.withSeriesLane(ids, async () => {
      const now = this.clock();
      const loaded = await this.loadSeries(ids, { settle: true });
      let program = loaded.program;
      const current = this.currentFor(loaded.series, program, now);
      await this.freezeElapsed({ ids, series: loaded.series, program, now, currentDate: current.date });
      // Dates before this one have passed and are held; a skipped date after it is still open.
      const openFrom = this.dateIgnoringSkips(loaded.series, program, now);

      if (await this.store.externalWrite(ids)) {
        this.logger.warn?.('agenda.plan.external_write', {
          seriesId,
          file: 'program',
          programRevision: program.revision,
        });
      }
      await this.reconcileJournal({ ids, program, now });
      const appliedOps = program.applied_ops || {};

      const applied = [];
      const rejected = [];
      const overwrote = [];
      const done = [];
      const seen = new Set();
      for (const command of commands) {
        const opId = command?.op_id;
        if (typeof opId !== 'string' || !opId) {
          this.reject({ rejected, seriesId, command, code: 'invalid_command' });
          continue;
        }
        if (seen.has(opId) || Object.hasOwn(appliedOps, opId)) {
          applied.push(opId);
          continue;
        }
        if (await this.store.hasOp({ ...ids, opId })) {
          const message = 'This change is too old to apply again; reload and make it afresh';
          this.reject({ rejected, seriesId, command, code: 'stale_op', message });
          continue;
        }
        if (command.type === 'restore' && !allowRestore) {
          this.reject({ rejected, seriesId, command, code: 'invalid_command' });
          continue;
        }
        const check = command.expect ? undoCheck(program, command.expect) : { clean: true };
        if (!check.clean && check.structural) {
          throw undoConflict(command);
        }
        const calendar = loaded.series.calendar;
        const step = this.tryCommand({ program, command, currentDate: openFrom, calendar });
        if (step.code) {
          this.reject({ rejected, seriesId, command, code: step.code, message: step.message });
          continue;
        }
        const unavailable = await this.unavailableGuest({ householdId, before: program, after: step.result.program });
        if (unavailable) {
          this.reject({ rejected, seriesId, command, code: unavailable.code, message: unavailable.message });
          continue;
        }
        const replaced = replacedValue(program, command);
        if (replaced !== undefined) {
          overwrote.push({ op_id: opId, value: replaced });
          this.logger.info?.('agenda.editor.overwrote', {
            seriesId,
            opId,
            rowId: command.row,
            date: command.date,
            clientId: device,
            replacedDigest: digestOf(replaced),
          });
        }
        if (!check.clean) {
          overwrote.push({ op_id: opId, value: check.current });
          this.logger.info?.('agenda.editor.overwrote', {
            seriesId,
            opId,
            undoes: command.undoes,
            clientId: device,
            beforeDigest: digestOf(check.current),
            afterDigest: digestOf(step.result.after),
          });
        }
        program = step.result.program;
        seen.add(opId);
        applied.push(opId);
        done.push({ command, result: step.result });
      }

      if (done.length) {
        const revision = program.revision + 1;
        const opIds = done.map(({ command }) => command.op_id);
        const recorded = recordOps({ appliedOps, opIds, revision, now });
        program = { ...program, revision, applied_ops: recorded };
        await this.store.writeProgram({ ...ids, document: program });
        await this.journal({ ids, done, actor, device, revision, now });
      }
      await this.writeLists({ ids, now });
      return { revision: program.revision, applied, overwrote, rejected };
    });
  }

  /**
   * A command (add-person, an undo's restore, any other) may not bring a guest
   * into the program, or give a guest a date they did not have, unless the
   * people directory knows the guest and the guest is active. The directory is
   * the writer's injected one; Agenda does not import identity. This is what
   * keeps a guest purge's reference check from racing a new reference.
   */
  async unavailableGuest({ householdId, before, after }) {
    for (const entry of gainedGuests(before.people, after.people)) {
      const found = await this.writer.directory.resolve({ householdId, person: entry.person });
      if (!found) {
        return { code: 'person_unknown', message: 'This guest is not in the people directory' };
      }
      if (found.active === false) {
        return { code: 'person_archived', message: 'This guest is archived; restore them in the people directory first' };
      }
    }
    return null;
  }

  tryCommand({ program, command, currentDate, calendar }) {
    let result;
    try {
      result = applyCommand(program, command, { currentDate, calendar });
    } catch (error) {
      return { code: error.code || 'invalid_command', message: error.message };
    }
    if (!validateProgram(result.program).valid) {
      return { code: 'invalid_document', message: 'The change would leave the program invalid' };
    }
    return { result };
  }

  reject({ rejected, seriesId, command, code, message }) {
    const opId = command?.op_id ?? null;
    const entry = { op_id: opId, code };
    if (message) {
      entry.message = message;
    }
    rejected.push(entry);
    this.logger.warn?.('agenda.program.rejected', {
      seriesId,
      opId,
      type: command?.type ?? null,
      date: command?.date ?? null,
      rowId: command?.row ?? null,
      reason: code,
    });
  }

  async journal({ ids, done, actor, device, revision, now }) {
    const at = now.toISOString();
    const entries = done.map(({ command, result }) => ({
      op_id: command.op_id,
      at,
      actor,
      device,
      type: command.type,
      target: commandTarget(command),
      dates: result.dates,
      before: result.before,
      after: result.after,
      revision,
    }));
    try {
      await this.store.appendJournal({ ...ids, entries });
    } catch (error) {
      // The program and its op ids are saved; the next batch records the gap.
      this.logger.error?.('agenda.program.journal_failed', {
        seriesId: ids.seriesId,
        revision,
        code: error.code ?? null,
        message: error.message,
      });
    }
    for (const entry of entries) {
      this.logger.info?.('agenda.program.command', {
        seriesId: ids.seriesId,
        opId: entry.op_id,
        type: entry.type,
        rowId: entry.target.row ?? null,
        date: entry.target.date ?? null,
        programRevision: revision,
        clientId: device,
        beforeDigest: digestOf(entry.before),
        afterDigest: digestOf(entry.after),
      });
    }
  }

  /**
   * Ops saved with the program but missing from the journal (a crash between
   * the two writes) are recorded once as a gap entry, so the audit log says
   * what it cannot show.
   */
  async reconcileJournal({ ids, program, now }) {
    const lastRevision = await this.store.lastJournalRevision(ids);
    const missing = Object.entries(program.applied_ops || {})
      .filter(([, entry]) => lastRevision === null || entry.revision > lastRevision)
      .sort((left, right) => left[1].revision - right[1].revision);
    if (!missing.length) {
      return;
    }
    const opIds = missing.map(([opId]) => opId);
    const revision = missing[missing.length - 1][1].revision;
    const entry = { type: 'journal-gap', at: now.toISOString(), op_ids: opIds, revision, target: {}, dates: null };
    try {
      await this.store.appendJournal({ ...ids, entries: [entry] });
    } catch (error) {
      // Still down: the gap stays in applied_ops and is recorded by a later batch.
      this.logger.error?.('agenda.program.journal_failed', {
        seriesId: ids.seriesId,
        revision,
        code: error.code ?? null,
        message: error.message,
      });
      return;
    }
    this.logger.warn?.('agenda.program.journal_gap', { seriesId: ids.seriesId, opIds, revision });
  }

  /** The program is saved; a failure here leaves the last written lists in place for the screens. */
  async writeLists({ ids, now }) {
    await this.syncFromProgram(ids);
    try {
      await this.writer.writeOpen({ ...ids, now });
    } catch (error) {
      this.logger.error?.('agenda.occurrence.write_failed', {
        seriesId: ids.seriesId,
        code: error.code ?? null,
        message: error.message,
      });
    }
  }

  /**
   * Rewrite the open lists now, outside a planner save (a date's own change,
   * a materializer switch): in the series lane, as keepCurrent and applyBatch
   * write, so a concurrent planner save cannot interleave with it.
   */
  async rewriteLists(ids) {
    return this.store.withSeriesLane(ids, async () => {
      const now = this.clock();
      if (this.planner() === 'series') await this.setAsideOffDay(ids, now);
      return this.writeLists({ ids, now });
    });
  }

  /**
   * Under `planner: series` a change of meeting day is a series command: the
   * open lists of dates no longer meetings are set aside in `_rescheduled`, as
   * the program's meeting-day change does. Callers hold the series lane.
   */
  async setAsideOffDay(ids, now) {
    const { series, program } = await this.loadSeries(ids);
    const openFrom = this.dateIgnoringSkips(series, program, now);
    const meets = new Set(meetingDatesFrom({ calendar: series.calendar, from: openFrom, count: 60 }).filter((date) => !series.calendar.since || date >= series.calendar.since));
    for (const entry of await this.store.listOccurrences(ids)) {
      const open = entry.broken || entry.document?.status === 'open';
      if (!open || entry.date < openFrom || meets.has(entry.date) || entry.sequence) continue;
      await this.store.moveOccurrenceAside({ ...ids, date: entry.date, folder: RESCHEDULED_FOLDER });
      this.logger.info?.('agenda.occurrence.rescheduled', { seriesId: ids.seriesId, date: entry.date });
    }
  }

  /** Open columns as the writer reads them (the series files under the series flag). */
  async openColumns(input) {
    return typeof this.writer.openColumns === 'function' ? this.writer.openColumns(input) : input.columns;
  }

  /** The series files brought in step with the program; never throws (logged). */
  async syncFromProgram(ids) {
    if (!this.syncSeries) return;
    try {
      await this.syncSeries(ids);
    } catch (error) {
      this.logger.error?.('agenda.series.sync_failed', { seriesId: ids.seriesId, code: error.code ?? null, field: error.field ?? null, message: error.message });
    }
  }

  /* ---------- meeting day ---------- */

  /**
   * Move the series to another meeting day: `series.yml` is written through
   * the series repository (`expectedEtag` is the series ETag), and inside its
   * write lane every date from the current meeting on moves to the new day
   * (portable/meetingDay.mjs), the open lists of the old dates are set aside
   * in `plans/_rescheduled/`, and the program is saved with revision + 1 and
   * the day it now meets on. Held meetings and history do not change.
   * A change whose program was saved but whose series was not is finished,
   * never repeated.
   */
  async changeMeetingDay({ householdId, seriesId, meetingDay, expectedEtag, actor = null }) {
    this.refuseOnSeries('meetingDay');
    if (!this.seriesRepository) {
      throw fail('feature_unavailable', 'The meeting day cannot be changed here');
    }
    const ids = { householdId, seriesId };
    let change = null;
    const saved = await this.seriesRepository.mutateSeries({
      householdId,
      seriesId,
      expectedEtag,
      movesDates: true,
      mutate: async (series) => {
        change = await this.moveDates({ ids, series, meetingDay, actor });
        const calendar = { ...series.calendar, meeting_day: meetingDay, since: change.since };
        return { ...series, calendar, updated_at: this.clock().toISOString() };
      },
    });
    this.logger.info?.('agenda.series.meeting_day_changed', {
      seriesId,
      from: change.fromDay,
      to: meetingDay,
      since: change.since,
      shift: change.shift,
      dates: change.dateMap,
      programRevision: change.revision,
      resumed: change.resumed,
      actor,
    });
    try {
      await this.keepCurrent(ids);
    } catch (error) {
      // The move is saved; screens and the next job write the new lists.
      this.logger.error?.('agenda.occurrence.write_failed', {
        seriesId,
        code: error.code ?? null,
        message: error.message,
      });
    }
    return { series: saved, revision: change.revision, shift: change.shift, dates: change.dateMap };
  }

  /**
   * The program's part of a meeting-day change; runs inside the series
   * repository's lane. When the program already records `meetingDay` (an
   * earlier attempt saved it, then failed before `series.yml`), nothing moves
   * again: the series write is all that is left.
   */
  async moveDates({ ids, series: stored, meetingDay, actor }) {
    if (!stored) {
      throw fail('not_found', 'Series not found');
    }
    if (stored.schema !== 'agenda-series/v2') {
      throw fail('series_not_migrated', 'This series still uses weekly plans');
    }
    if (stored.status !== 'active') {
      throw fail('series_archived', 'This series is archived');
    }
    const programFile = await this.store.readProgram(ids);
    if (!programFile) {
      throw fail('not_found', 'Program not found');
    }
    const program = programFile.document;
    const calendar = programCalendar(stored.calendar, program);
    if (calendar.meeting_day === meetingDay) {
      if (stored.calendar.meeting_day === meetingDay) {
        throw fail('same_meeting_day', 'The series already meets on that day');
      }
      const since = program.meeting_day.since;
      return { fromDay: stored.calendar.meeting_day, since, shift: null, dateMap: {}, revision: program.revision, resumed: true };
    }
    const series = { ...stored, calendar };
    const now = this.clock();
    const current = this.currentFor(series, program, now);
    await this.freezeElapsed({ ids, series, program, now, currentDate: current.date });
    const occurrences = program.occurrences || {};
    const history = await this.store.readHistory(ids);
    const lastHeld = Object.keys(history.held).sort().pop() ?? null;
    const plan = meetingDayChange({ now, calendar, occurrences, meetingDay, lastHeld });
    if (plan.tonight) {
      throw fail('meeting_tonight', 'The meeting is tonight; change the day once it is over');
    }
    if (await this.meetingsNotHeld({ ids, series, program, history, before: plan.from })) {
      throw fail('meeting_not_held', 'A meeting that has passed is not held yet; try again later');
    }
    if (plan.tooFar) {
      throw fail('meeting_day_too_far', 'The next meeting would move more than six days');
    }
    const oldDay = calendar.meeting_day;
    const moved = moveProgramDates(program, { from: plan.from, shift: plan.shift, oldDay });
    const next = {
      ...moved.program,
      revision: program.revision + 1,
      meeting_day: { day: meetingDay, since: plan.first },
    };
    if (!validateProgram(next).valid) {
      throw fail('invalid_document', 'The moved program would be invalid');
    }
    for (const entry of await this.store.listOccurrences(ids)) {
      const open = entry.broken || entry.document.status === 'open';
      if (open && entry.date >= plan.from) {
        await this.store.moveOccurrenceAside({ ...ids, date: entry.date, folder: RESCHEDULED_FOLDER });
      }
    }
    await this.store.writeProgram({ ...ids, document: next });
    await this.journalDayChange({ ids, actor, now, revision: next.revision, from: oldDay, to: meetingDay, plan, dateMap: moved.dateMap });
    return {
      fromDay: oldDay, since: plan.first, shift: plan.shift, dateMap: moved.dateMap, revision: next.revision, resumed: false,
    };
  }

  /**
   * Whether a passed meeting before `before` is still not held (a backfill
   * waiting for a content source): its date would be lost once the day moves.
   */
  async meetingsNotHeld({ ids, series, program, history, before }) {
    const openLists = new Map();
    for (const entry of await this.store.listOccurrences(ids)) {
      const document = entry.document;
      if (document?.status === 'open' && !program.occurrences?.[document.meeting_on]?.skipped) {
        openLists.set(document.meeting_on, document);
      }
    }
    return this.passedMeetings({ series, program, history, openLists, currentDate: before }).length > 0;
  }

  /** One journal line for the move, so the series' history of changes names it. */
  async journalDayChange({ ids, actor, now, revision, from, to, plan, dateMap }) {
    const entry = {
      op_id: `meeting-day-${revision}`,
      at: now.toISOString(),
      actor,
      device: null,
      type: 'meeting-day',
      target: {},
      dates: null,
      before: { meeting_day: from },
      after: { meeting_day: to, since: plan.first, shift: plan.shift, dates: dateMap },
      revision,
    };
    try {
      await this.store.appendJournal({ ...ids, entries: [entry] });
    } catch (error) {
      this.logger.error?.('agenda.program.journal_failed', {
        seriesId: ids.seriesId,
        revision,
        code: error.code ?? null,
        message: error.message,
      });
    }
  }

  /* ---------- table ---------- */

  /**
   * Columns for `count` meeting dates from `from`. Dates before the current
   * meeting are held and read from their files; the rest are resolved.
   * Read-only and lane-free: holding passed meetings is the job's (keepCurrent).
   */
  async table({ householdId, seriesId, from, count = HELD_COLUMNS_BEFORE + 1 + OPEN_COLUMNS_AFTER }) {
    const ids = { householdId, seriesId };
    const table = await this.readTable({ ids, from, count });
    // Asked outside the write lane, so a slow source never holds a save.
    const shown = table.columns.filter((column) => !column.held);
    const unplayable = await this.unplayable.find(shownInputs(shown), { householdId });
    return withUnplayable(table, unplayable);
  }

  /**
   * A pure read: no series lane, no settling, no holding. A meeting-day change
   * half saved is read with the program's day. A passed meeting the job has
   * not held yet shows as held (`pendingHold`) with the rows the job will hold:
   * its written list, or what the job fills it in with when it has none. The
   * open dates after it resolve as they will once it is held.
   */
  async readTable({ ids, from, count, onCompared = null }) {
    const { seriesId } = ids;
    const now = this.clock();
    const { series, program, seriesDigest } = await this.loadSeries(ids);
    const calendar = series.calendar;
    const current = this.currentFor(series, program, now);
    const openFrom = this.dateIgnoringSkips(series, program, now);

    const start = from ?? addDays(current.date, -7 * HELD_COLUMNS_BEFORE);
    const storedState = await this.readHeld(ids, program);
    const { state: heldState, pending } = await this.pendingHolds({
      ids, series, program, state: storedState, currentDate: current.date, now,
    });
    // A bonus meeting (Phase 9) is a column of its own, placed among these by the day it met.
    const recurringHeld = storedState.columns.filter((column) => !column.bonus);
    const dates = datesBeforeSince({
      dates: meetingDatesFrom({ calendar, from: start, count }),
      since: calendar.since,
      held: [...recurringHeld.map((column) => column.date), ...pending.keys()],
      occurrences: program.occurrences || {},
    });
    const heldByDate = new Map(recurringHeld.map((column) => [column.date, column]));

    const lastDate = dates[dates.length - 1];
    let resolved = [];
    if (lastDate >= openFrom) {
      const open = openDates({
        calendar,
        lastHeldDate: heldState.lastHeldDate,
        current: openFrom,
        through: lastDate,
      });
      const { sequences } = await this.writer.loadSequences({ program, seriesId });
      const { held, played, history } = heldState;
      resolved = resolveTable({ program, dates: open, held, played, sequences, history });
      const comparison = this.compareOpen(ids, { series, program, columns: resolved, held, sequences });
      onCompared?.(comparison);
      resolved = await this.openColumns({ ids, program, columns: resolved, held, sequences, bonuses: { from: dates[0], through: lastDate } });
    }
    const resolvedByDate = new Map(resolved.filter((column) => !column.bonus).map((column) => [column.date, column]));

    const columns = dates.map((date) => {
      if (date < openFrom) {
        const heldOn = program.occurrences?.[date]?.held_on || date;
        if (pending.has(date)) {
          const rows = heldRows(program, pending.get(date));
          return { date, held: true, pendingHold: true, skipped: false, heldOn, rows };
        }
        const held = heldByDate.get(date);
        const rows = held ? heldRows(program, held) : [];
        const skipped = Boolean(program.occurrences?.[date]?.skipped);
        return { date, held: true, skipped, heldOn, rows };
      }
      const column = resolvedByDate.get(date) ?? { date, skipped: false, heldOn: date, rows: [] };
      return { ...column, held: false };
    });
    const inRange = (column) => column.heldOn >= dates[0] && column.heldOn <= lastDate;
    const bonuses = [
      ...storedState.columns.filter((column) => column.bonus && inRange(column)).map((column) => ({
        date: column.date, occurrenceId: column.occurrenceId, bonus: true, held: true, skipped: false, heldOn: column.heldOn, title: column.title, rows: heldRows(program, column),
      })),
      ...resolved.filter((column) => column.bonus).map((column) => ({ ...column, held: false })),
    ];

    // Phase 10: the planner on the series sends series commands, which take no revision and no ETag (F2).
    const onSeries = this.planner() === 'series';
    const { revision: _revision, ...unversioned } = program;
    return {
      series: {
        series_id: series.series_id, title: series.title, image: series.image ?? null, calendar,
        ...(onSeries ? {} : { etag: seriesEtag(seriesDigest) }),
      },
      ...(onSeries ? { planner: 'series', itemIds: (await this.itemIds?.(ids)) ?? {} } : { revision: program.revision }),
      current,
      program: onSeries ? unversioned : program,
      columns: withBonusColumns(columns, bonuses),
      // A date's own changes (one-off items, hiding, start time) are offered only under the series flag.
      dateChanges: this.materializer() === 'series',
      // Bonus meetings need the series files and the held reads from the closed date files (Phase 9).
      bonusMeetings: this.bonusMeetings(),
    };
  }

  /**
   * What freezeElapsed would hold, read only. Returns `pending`, a Map of each
   * passed, unskipped meeting not yet in history to its column: from its
   * written list, or, when it has none, the list the job will fill it in with
   * (missedPlan, from what was held before it). `state` is the held state with
   * those meetings held in order, as the job will hold them. As in
   * freezeElapsed, nothing after a meeting still waiting for a source is
   * counted held; a meeting before the last held one is shown but not counted.
   */
  async pendingHolds({ ids, series, program, state, currentDate, now }) {
    const occurrences = program.occurrences || {};
    const history = await this.store.readHistory(ids);
    const lists = new Map();
    for (const { document } of await this.store.listOccurrences(ids)) {
      const date = document?.meeting_on;
      if (document && !occurrences[date]?.skipped && !history.held[date]) {
        lists.set(date, document);
      }
    }
    const pending = new Map();
    let held = state;
    let inOrder = true;
    for (const date of this.passedMeetings({ series, program, history, openLists: lists, currentDate })) {
      const following = inOrder && (held.lastHeldDate === null || date > held.lastHeldDate);
      let plan = lists.get(date);
      let waiting = false;
      if (!plan) {
        const before = following
          ? held
          : await this.heldState.read({ ...ids, occurrences, rows: program.rows, before: date });
        ({ plan, waiting } = await this.missedPlan({ ids, series, program, date, now, state: before }));
      }
      const meeting = { date, plan, rows: historyEntry(plan).rows, programRows: program.rows };
      const empty = { lastHeldDate: null, columns: [], held: {}, history: {} };
      pending.set(date, withHeldMeeting(empty, meeting).columns[0]);
      if (following && !waiting) {
        held = withHeldMeeting(held, meeting);
      } else {
        inOrder = false;
      }
    }
    return { state: held, pending };
  }

  /** Journal entries, newest first, optionally only those touching one meeting date. */
  async readJournal({ householdId, seriesId, date, limit }) {
    await this.loadSeries({ householdId, seriesId });
    const written = await this.store.readJournal({ householdId, seriesId, date, limit });
    // Under `planner: series` the program's own journal ends at the switch: its entries are shown, never undone.
    const program = this.planner() === 'series' ? written.map((entry) => ({ ...entry, undoable: false })) : written;
    if (!date || !this.dateChanges || this.materializer() !== 'series') {
      return program;
    }
    try {
      return mergeJournal(program, await this.dateChanges({ householdId, seriesId, date }), limit);
    } catch (error) {
      this.logger.warn?.('agenda.journal.date_changes_unreadable', { seriesId, date, code: error.code ?? null, message: error.message });
      return program;
    }
  }

  /** Whether `within` can be walked in order, for a row's "next" setting. Throws not_sequenceable. */
  async checkSequence({ householdId, seriesId, within }) {
    await this.loadSeries({ householdId, seriesId });
    const result = await this.writer.sequenceSource.sequence({ contentId: within });
    return { ok: true, title: result.title ?? null, count: result.ids.length };
  }

  /** The input each row played at the last held meeting where it played. */
  async heldValues({ householdId, seriesId }) {
    const { program } = await this.loadSeries({ householdId, seriesId });
    const state = await this.readHeld({ householdId, seriesId }, program);
    return state.played ?? state.held;
  }
}
