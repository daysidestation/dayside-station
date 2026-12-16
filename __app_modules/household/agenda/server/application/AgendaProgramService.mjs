/**
 * The planner's reads over a series (Phase 10): the table (held columns from
 * the closed occurrences, open columns resolved from the stored series), the
 * meeting the screens offer now, the held values, the changes journal and the
 * sequence check. It writes nothing and takes no lane: the planner's edits are
 * series commands (ApplyCommands), and closing a passed meeting is the job's
 * (CloseDueOccurrences).
 */
import { UnplayableInputs } from './UnplayableInputs.mjs';
import { mergeJournal } from './dateChangeEntries.mjs';
import { currentOccurrence, meetingDatesFrom, addDays, localDate } from '../../portable/occurrences.mjs';
import { openFromDate } from '../../portable/meetingDay.mjs';
import { resolveTable } from '../../portable/resolveTable.mjs';
import { rowState } from '../../portable/presence.mjs';
import { openDates } from './OccurrenceLists.mjs';
import { HELD_COLUMNS_BEFORE, OPEN_COLUMNS_AFTER } from '../domain/agendaPolicy.mjs';

const WEEK_DAYS = 7; // literal: a unit

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function heldRowState(program, rowId, column, item) {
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

/** A closed held column's rows, in the program's row order; a bonus's own items after them. */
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
    // A closed occurrence freezes what an item showed and played, not its action: the row's own is shown.
    const action = program.rows?.[rowId]?.item?.action;
    if (copy.action === undefined && typeof action === 'string' && action) {
      copy.action = action;
    }
    rows.push({ rowId, state: heldRowState(program, rowId, column, item), item: copy, source: 'held', flags: [] });
  }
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

/** The table with `cannot_play` on each open cell whose input is in `unplayable`. Pure; held dates are untouched. */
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

/** Before a change of meeting day, only the dates that were held or skipped on the old day. */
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
   * `store`: the program shape read from the stored series (SeriesProgramView);
   * `lists`: the lists on read (OccurrenceLists); `heldState`: the held state
   * of the closed occurrences; `dateChanges(ids)`: the series journal's entries
   * for a date; `itemIds(ids)`: the series item each planner row is.
   */
  constructor({ store, lists, heldState, clock = () => new Date(), logger = console, playability = null, after = null, dateChanges = null, itemIds = null }) {
    if (!store?.readProgram || typeof lists?.openTable !== 'function' || typeof heldState?.read !== 'function') {
      throw new Error('AgendaProgramService requires the program view, the lists and the held state');
    }
    Object.assign(this, { store, lists, heldState, clock, logger, dateChanges, itemIds });
    this.unplayable = new UnplayableInputs({ playability, clock, logger, after });
  }

  /** The series and its program, read from the stored series. */
  async loadSeries(ids) {
    const found = await this.lists.source(ids);
    if (!found) {
      throw fail('not_found', 'Series not found');
    }
    return found;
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
    const alsoToday = bonuses.filter((entry) => entry.heldOn === shown.heldOn && entry.occurrenceId !== shown.occurrenceId);
    if (bonus) return { series, program, current: shown, skipped: null, alsoToday };
    const unskipped = this.dateIgnoringSkips(series, program, now);
    const skipped = unskipped < current.date ? unskipped : null;
    return { series, program, current, skipped, alsoToday };
  }

  /** Bonus meetings can always be added: the stored series is the source and held reads come from the closed occurrences. */
  bonusMeetings() {
    return true;
  }

  /** The open, uncancelled bonus meetings that have not rolled over, in the order they meet. */
  async openBonuses(ids, now) {
    const bonuses = await this.lists.openBonuses(ids);
    return bonuses.filter((bonus) => !bonus.skipped && bonus.closesAt > now);
  }

  /** The current meeting as if nothing were skipped: dates before it have passed. */
  dateIgnoringSkips(series, program, now) {
    return openFromDate({ now, calendar: series.calendar, occurrences: program.occurrences || {} });
  }

  /**
   * Columns for `count` meeting dates from `from`. Dates before the current
   * meeting are held (from their closed occurrences); the rest are resolved.
   */
  async table({ householdId, seriesId, from, count = HELD_COLUMNS_BEFORE + 1 + OPEN_COLUMNS_AFTER }) {
    const ids = { householdId, seriesId };
    const table = await this.readTable({ ids, from, count });
    // Asked outside any lane, so a slow source never holds a save.
    const shown = table.columns.filter((column) => !column.held);
    const unplayable = await this.unplayable.find(shownInputs(shown), { householdId });
    return withUnplayable(table, unplayable);
  }

  /**
   * A pure read. A meeting that has passed but is not closed yet shows as held
   * (`pendingHold`) with the rows it resolves to, which is what its close
   * freezes; the open dates after it resolve on from it.
   */
  async readTable({ ids, from, count }) {
    const now = this.clock();
    const { series, program } = await this.loadSeries(ids);
    const calendar = series.calendar;
    const occurrences = program.occurrences || {};
    const current = this.currentFor(series, program, now);
    const openFrom = this.dateIgnoringSkips(series, program, now);
    const start = from ?? addDays(current.date, -WEEK_DAYS * HELD_COLUMNS_BEFORE);
    const heldState = await this.heldState.read({ ...ids, occurrences, rows: program.rows });
    const recurringHeld = heldState.columns.filter((column) => !column.bonus);
    // Passed meetings after the last closed one, not closed yet.
    const passed = heldState.lastHeldDate && openFrom > addDays(heldState.lastHeldDate, 1)
      ? openDates({ calendar, lastHeldDate: heldState.lastHeldDate, current: openFrom, through: addDays(openFrom, -1) }).filter((date) => !occurrences[date]?.skipped)
      : [];
    const dates = datesBeforeSince({
      dates: meetingDatesFrom({ calendar, from: start, count }),
      since: calendar.since,
      held: [...recurringHeld.map((column) => column.date), ...passed],
      occurrences,
    });
    const heldByDate = new Map(recurringHeld.map((column) => [column.date, column]));
    const lastDate = dates[dates.length - 1];
    let resolved = [];
    if (lastDate >= (passed[0] ?? openFrom)) {
      const open = openDates({ calendar, lastHeldDate: heldState.lastHeldDate, current: openFrom, through: lastDate });
      const { sequences } = await this.lists.loadSequences({ program, seriesId: ids.seriesId });
      const { held, played, history } = heldState;
      const columns = resolveTable({ program, dates: open, held, played, sequences, history });
      resolved = await this.lists.seriesColumns.overlay({ ids, program, columns, held, sequences, bonuses: { from: dates[0], through: lastDate } });
    }
    const resolvedByDate = new Map(resolved.filter((column) => !column.bonus).map((column) => [column.date, column]));
    const columns = dates.map((date) => {
      if (date < openFrom) {
        const heldOn = occurrences[date]?.held_on || date;
        const pending = resolvedByDate.get(date);
        if (pending && passed.includes(date)) {
          return { date, held: true, pendingHold: true, skipped: false, heldOn, rows: pending.rows };
        }
        const held = heldByDate.get(date);
        const rows = held ? heldRows(program, held) : [];
        const skipped = Boolean(occurrences[date]?.skipped);
        return { date, held: true, skipped, heldOn, rows };
      }
      const column = resolvedByDate.get(date) ?? { date, skipped: false, heldOn: date, rows: [] };
      return { ...column, held: false };
    });
    const inRange = (column) => column.heldOn >= dates[0] && column.heldOn <= lastDate;
    const bonuses = [
      ...heldState.columns.filter((column) => column.bonus && inRange(column)).map((column) => ({
        date: column.date, occurrenceId: column.occurrenceId, bonus: true, held: true, skipped: false, heldOn: column.heldOn, title: column.title, rows: heldRows(program, column),
      })),
      ...resolved.filter((column) => column.bonus).map((column) => ({ ...column, held: false })),
    ];
    // The planner sends series commands, which take no revision and no ETag (F2).
    const { revision: _revision, ...unversioned } = program;
    return {
      series: { series_id: series.series_id, title: series.title, image: series.image ?? null, calendar },
      planner: 'series',
      itemIds: (await this.itemIds?.(ids)) ?? {},
      current,
      program: unversioned,
      columns: withBonusColumns(columns, bonuses),
      dateChanges: true,
      bonusMeetings: this.bonusMeetings(),
    };
  }

  /**
   * The series journal's changes touching one meeting date, newest first. The
   * old program journal is no longer read; without a date there is nothing.
   */
  async readJournal({ householdId, seriesId, date, limit }) {
    await this.loadSeries({ householdId, seriesId });
    if (!date || !this.dateChanges) {
      return [];
    }
    try {
      return mergeJournal([], await this.dateChanges({ householdId, seriesId, date }), limit);
    } catch (error) {
      this.logger.warn?.('agenda.journal.date_changes_unreadable', { seriesId, date, code: error.code ?? null, message: error.message });
      return [];
    }
  }

  /** Whether `within` can be walked in order, for a row's "next" setting. Throws not_sequenceable. */
  async checkSequence({ householdId, seriesId, within }) {
    await this.loadSeries({ householdId, seriesId });
    const result = await this.lists.sequenceSource.sequence({ contentId: within });
    return { ok: true, title: result.title ?? null, count: result.ids.length };
  }

  /** The input each row played at the last held meeting where it played. */
  async heldValues({ householdId, seriesId }) {
    const { program } = await this.loadSeries({ householdId, seriesId });
    const state = await this.heldState.read({ householdId, seriesId, occurrences: program.occurrences, rows: program.rows });
    return state.played ?? state.held;
  }
}
