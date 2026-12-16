/**
 * The program shape, read from the stored series (Phase 10). The series
 * and its occurrences are the only source: the
 * program and the v2 series document are in-memory interchange shapes for the
 * readers that still speak them (the planner table, the list resolver, the
 * closing schedule, the guest reference check), computed on every read and
 * never written. Nothing of the retired series layout is read.
 *
 * `readSeries` is the v2 series document the series says (its calendar from
 * the first meeting-day rule; a later rule is the projection's
 * `meeting_day`). `readProgram` is `projectProgram` over an empty base: every
 * row is the series item (its id the item's first alias, the row id the
 * lists have always carried), the list-wide play options are the series'
 * `options`, the people are the standing people and each date's additions,
 * and the skips, moves and notes of closed dates come from their closed date
 * records. Facts from the first open date on (the day after the last closed
 * one) come from the open occurrences.
 *
 * A projection the program contract refuses is repaired, never handed out:
 * each refused row is left out, and a program still refused has no rows; both
 * are logged `agenda.planner.projection_invalid`. What the program shape
 * cannot hold is logged once per distinct diagnostic as
 * `agenda.planner.not_projected`. A series with no meeting-day rule (only
 * one-off meetings) has no program.
 */
import { projectProgram } from '../domain/services/seriesToProgram.mjs';
import { validateProgram } from '../domain/programContract.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';

const PROGRAM_SCHEMA = 'agenda-program/v1';
const SERIES_SCHEMA = 'agenda-series/v2';

/** The series' etag: its version, so a write that names an older one is refused. */
export function seriesEtag(version) {
  return `"series-v${version}"`;
}

/** The v2 series document a series says, or null for a series with no meeting-day rule. */
export function seriesDocumentOf(aggregate, householdId) {
  const plain = aggregate.toPlain();
  const rule = plain.recurrence?.rules?.[0];
  if (!rule) return null;
  const calendar = {
    frequency: rule.frequency,
    timezone: plain.recurrence.timezone,
    meeting_day: rule.day,
    rollover: plain.recurrence.rolloverTime,
    ...(rule.since ? { since: rule.since } : {}),
  };
  return {
    schema: SERIES_SCHEMA,
    household_id: householdId,
    series_id: plain.id,
    revision: aggregate.version,
    title: plain.title,
    status: plain.status,
    ...(plain.image ? { image: plain.image } : {}),
    calendar,
  };
}

/** The skip, move and note a closed recurring date says, as a program `occurrences` entry, or null. */
function closedFact(occurrence) {
  const plain = occurrence.toPlain();
  const date = occurrence.id.date;
  const entry = {};
  if (plain.status === 'skipped') entry.skipped = true;
  if (plain.movedTo && plain.movedTo !== date) entry.held_on = plain.movedTo;
  if (typeof plain.note === 'string' && plain.note) entry.note = plain.note;
  return Object.keys(entry).length ? entry : null;
}

/** The day after the last closed recurring date, or null. */
function firstOpenAfter(closed) {
  const last = closed.map((occurrence) => occurrence.id.date).sort().at(-1);
  return last ? LocalDate.parse(last).addDays(1).toString() : null;
}

export class SeriesProgramView {
  #reported = new Set();

  /**
   * `series`: ISeriesRepository (with `list`); `occurrences`:
   * IOccurrenceRepository; `parametersOf`, `settingsOf`, `consumerOf`: the
   * item types' answers, as projectProgram takes them.
   */
  constructor({ series, occurrences, parametersOf = null, settingsOf = null, consumerOf = null, logger = console }) {
    if (!series?.get || !series?.list || !occurrences?.listOpen || !occurrences?.listClosed) {
      throw new Error('SeriesProgramView dependencies required');
    }
    Object.assign(this, { series, occurrences, parametersOf, settingsOf, consumerOf, logger });
    this.check = validateProgram;
  }

  reportUnreadable(ids, invalid) {
    this.reportedUnreadable ??= new Set();
    for (const entry of invalid) {
      const where = entry?.path ?? entry?.field ?? String(entry);
      const key = `${ids.householdId}:${where}`;
      if (this.reportedUnreadable.has(key)) continue;
      this.reportedUnreadable.add(key);
      this.logger.warn?.('agenda.occurrence.unreadable_record', { seriesId: ids.seriesId, path: where, code: entry?.code ?? null });
    }
  }

  listSeriesIds({ householdId }) {
    return this.series.list({ householdId });
  }

  /** The series aggregate, or null when none is stored. */
  async aggregate(ids) {
    if (!await this.series.exists(ids)) return null;
    return this.series.get(ids);
  }

  /**
   * `{program, calendar, diagnostics, repaired, legacy, series}` for a series,
   * or null when none is stored or it has no meeting-day rule. `pending`
   * (`{series, occurrences}`): the series and changed dates as an op not yet
   * written would leave them.
   */
  async project(ids, { pending = null, report = true } = {}) {
    const aggregate = pending?.series ?? await this.aggregate(ids);
    if (!aggregate) return null;
    const legacy = seriesDocumentOf(aggregate, ids.householdId);
    if (!legacy) return null;
    // An occurrence that cannot be read never blocks the series: it is left out, and named once.
    const invalid = [];
    const closed = await this.occurrences.listClosed({ householdId: ids.householdId, seriesId: ids.seriesId, invalid });
    const recurringClosed = closed.filter((occurrence) => occurrence.origin !== 'extra');
    const from = firstOpenAfter(recurringClosed);
    const stored = await this.occurrences.listOpen({ householdId: ids.householdId, seriesId: ids.seriesId, invalid });
    this.reportUnreadable(ids, invalid);
    const byId = new Map(stored.map((occurrence) => [occurrence.id.toString(), occurrence]));
    for (const occurrence of pending?.occurrences ?? []) {
      if (occurrence.isClosed) byId.delete(occurrence.id.toString());
      else byId.set(occurrence.id.toString(), occurrence);
    }
    const open = [...byId.values()]
      .filter((occurrence) => occurrence.origin !== 'extra' && (!from || occurrence.id.date >= from))
      .map((occurrence) => occurrence.toPlain());
    const occurrences = {};
    for (const occurrence of recurringClosed) {
      const fact = closedFact(occurrence);
      if (fact) occurrences[occurrence.id.date] = fact;
    }
    const plain = aggregate.toPlain();
    const base = {
      schema: PROGRAM_SCHEMA,
      household_id: ids.householdId,
      series_id: ids.seriesId,
      revision: 0,
      ...(plain.options ? { metadata: { ...plain.options } } : {}),
      people: [],
      sections: [],
      rows: {},
      occurrences,
    };
    const result = projectProgram({
      legacy, base, series: plain, dates: open, from, parametersOf: this.parametersOf, settingsOf: this.settingsOf,
      consumerOf: this.consumerOf, isMeeting: (date) => aggregate.recurrence.produces(date),
    });
    if (report) this.report(ids, result.diagnostics);
    const repaired = this.repair(result);
    if (repaired.length && report) {
      // literal: a few errors are enough for the log line
      this.logger.error?.('agenda.planner.projection_invalid', { seriesId: ids.seriesId, repaired, errors: (this.check(result.unrepaired).errors ?? []).slice(0, 5) });
    }
    const { unrepaired, ...shown } = result;
    return { ...shown, repaired, legacy, series: aggregate };
  }

  /**
   * Makes `result.program` one the contract accepts, in place: refused rows are
   * left out, and a program still refused has no rows at all.
   * `result.unrepaired` keeps what was projected. → what was repaired.
   */
  repair(result) {
    result.unrepaired = result.program;
    const first = this.check(result.program);
    if (first.valid) return [];
    const leaveOut = (target, rowIds) => {
      for (const rowId of rowIds) {
        delete target.rows[rowId];
        for (const section of target.sections ?? []) section.rows = section.rows.filter((id) => id !== rowId);
      }
    };
    const rowIds = [...new Set((first.errors ?? []).map((error) => /^rows\.([^.]+)/.exec(error.field ?? '')?.[1]).filter(Boolean))];
    const others = (first.errors ?? []).filter((error) => !/^rows\./.test(error.field ?? ''));
    if (!others.length) {
      const program = structuredClone(result.program);
      leaveOut(program, rowIds);
      if (this.check(program).valid) {
        result.program = program;
        return rowIds.map((rowId) => ({ rowId, as: 'left_out' }));
      }
    }
    const empty = structuredClone(result.program);
    leaveOut(empty, Object.keys(empty.rows ?? {}));
    result.program = empty;
    return [{ rowId: null, as: 'no_rows' }];
  }

  /**
   * ApplyCommands' `beforeCommit`: refuses (409 `projection_invalid`) an op
   * after which the program could not show what the series says: a row it
   * would have to repair, or a setup or defaults it could not project
   * (`setup_not_projected`, `defaults_not_projected`), that it did not before.
   * Compared row by row and item by item, so a series already being repaired
   * still refuses a second row breaking; an op may always mend.
   */
  async checkPending({ householdId, seriesId, series, occurrences }) {
    const ids = { householdId, seriesId };
    const after = await this.project(ids, { pending: { series, occurrences }, report: false });
    if (!after) return;
    const added = [...problemsOf(after)];
    if (!added.length) return;
    const before = problemsOf(await this.project(ids, { report: false }));
    const newly = added.filter((problem) => !before.has(problem));
    if (!newly.length) return;
    throw Object.assign(new Error('The planner could not show that change: it is not saved'), { code: 'projection_invalid', problems: newly });
  }

  /** The program, projected; null when the series has none. */
  async readProgram(ids) {
    const projected = await this.project(ids);
    if (!projected) return null;
    return { document: projected.program, projected: true };
  }

  /** The v2 series document, its calendar as the projection says it; null when the series has none. */
  async readSeries(ids) {
    const projected = await this.project(ids, { report: false });
    if (!projected) return null;
    const etag = seriesEtag(projected.series.version);
    return { document: { ...projected.legacy, calendar: projected.calendar }, etag };
  }

  report(ids, diagnostics) {
    for (const entry of diagnostics) {
      const key = `${ids.seriesId}|${JSON.stringify(entry)}`;
      if (this.#reported.has(key)) continue;
      this.#reported.add(key);
      this.logger.warn?.('agenda.planner.not_projected', { seriesId: ids.seriesId, ...entry });
    }
  }
}

// What the planner could not show of a projection, each named once: a repaired row, or an item it could not project.
const UNSHOWN = new Set(['setup_not_projected', 'defaults_not_projected', 'availability_not_projected']);
function problemsOf(projected) {
  const problems = new Set();
  if (!projected) return problems;
  for (const entry of projected.repaired ?? []) problems.add(`repaired:${entry.rowId ?? '*'}`);
  for (const entry of projected.diagnostics ?? []) {
    if (UNSHOWN.has(entry.code)) problems.add(`${entry.code}:${entry.itemId ?? entry.rowId}`);
  }
  return problems;
}
