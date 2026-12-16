/**
 * The program store as the planner's source says it (Phase 10). Under the
 * `planner: series` setting the series files are the source: every reader of
 * the program (the planner table, the list writer, the hold, the closing
 * schedule, the guest reference check) reads the program projected from the
 * series and the open date files (projectProgram), and the program file is
 * never written again (`planner_series`). Under `planner: program` this is the
 * store itself. Everything else is the store's.
 *
 * `from`, the first date whose facts come from the date files, is the day
 * after the last held meeting: the later of the held history's last date and
 * the last closed date file. A projection that cannot be read fails the read
 * (it is never the stale program), and so does one the program contract
 * refuses (`projection_invalid`, logged `agenda.planner.projection_invalid`):
 * no reader is ever handed a program the store would not write. What the program shape cannot hold is
 * logged once per distinct diagnostic as `agenda.planner.not_projected`.
 *
 * `raw` is the store itself, for the planner switch (its rollback writes the
 * projection as the program) and the cutover's last sync.
 */
import { projectProgram } from '../domain/services/seriesToProgram.mjs';
import { validateProgram } from '../domain/programContract.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { programCalendar } from '../../portable/meetingDay.mjs';

const PROGRAM_SERIES = 'agenda-series/v2';

const REFUSALS = {
  command: 'The planner now plans the series: reload the planner',
  undo: 'This change was made before the planner moved to the series files and can no longer be undone: change it back by hand',
  meetingDay: 'The meeting day is now changed as a series command: reload the planner',
};

/** `planner_series` (409): the program is no longer written. */
export function plannerSeriesRefusal(kind = 'command') {
  return Object.assign(new Error(REFUSALS[kind] ?? REFUSALS.command), { code: 'planner_series' });
}

export class SeriesProgramView {
  #reported = new Set();

  /**
   * `store`: the program store; `series`: ISeriesRepository; `occurrences`:
   * IOccurrenceRepository; `planner()`: 'series' | 'program'; `parametersOf`:
   * as programToSeries takes it; `settingsOf`: its inverse (projectProgram).
   */
  constructor({ store, series, occurrences, planner, parametersOf = null, settingsOf = null, consumerOf = null, logger = console }) {
    if (!store?.readProgram || !series?.get || !occurrences?.listOpen || typeof planner !== 'function') {
      throw new Error('SeriesProgramView dependencies required');
    }
    Object.assign(this, { store, series, occurrences, planner, parametersOf, settingsOf, consumerOf, logger });
    this.check = validateProgram;
  }

  /** The store, with the program read from the series under `planner: series`. */
  wrap() {
    const view = this;
    const overrides = {
      raw: this.store,
      readProgram: (ids) => view.readProgram(ids),
      readSeries: (ids) => view.readSeries(ids),
      writeProgram: (input) => view.writeProgram(input),
    };
    return new Proxy(this.store, {
      get(target, key) {
        if (Object.hasOwn(overrides, key)) return overrides[key];
        const value = target[key];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  active() {
    return this.planner() === 'series';
  }

  /**
   * `{program, calendar, diagnostics, repaired}` for a series, or null when it
   * has no program or no series file. `pending` (`{series, occurrences}`): the
   * series and changed dates as an op not yet written would leave them.
   *
   * Never handed out invalid, and never thrown (a reader, the rollback included,
   * always gets a program the store would write): a row the program contract
   * refuses is the base row again, or left out when the base has none; anything
   * else refused is the base program. Each is logged `agenda.planner.projection_invalid`
   * and named in `repaired`.
   */
  async project(ids, { pending = null, report = true } = {}) {
    const legacy = (await this.store.readSeries(ids))?.document;
    const base = (await this.store.readProgram(ids))?.document;
    if (legacy?.schema !== PROGRAM_SERIES || !base) return null;
    if (!pending?.series && !await this.series.exists(ids)) return null;
    const aggregate = pending?.series ?? await this.series.get(ids);
    const from = await this.firstOpenDate(ids);
    const stored = await this.occurrences.listOpen({ householdId: ids.householdId, seriesId: ids.seriesId });
    const byId = new Map(stored.map((occurrence) => [occurrence.id.toString(), occurrence]));
    for (const occurrence of pending?.occurrences ?? []) {
      if (occurrence.isClosed) byId.delete(occurrence.id.toString());
      else byId.set(occurrence.id.toString(), occurrence);
    }
    const open = [...byId.values()]
      .filter((occurrence) => occurrence.origin !== 'extra' && (!from || occurrence.id.date >= from))
      .map((occurrence) => occurrence.toPlain());
    const result = projectProgram({
      legacy: { ...legacy, calendar: programCalendar(legacy.calendar, base) },
      base, series: aggregate.toPlain(), dates: open, from, parametersOf: this.parametersOf, settingsOf: this.settingsOf,
      consumerOf: this.consumerOf, isMeeting: (date) => aggregate.recurrence.produces(date),
    });
    if (report) this.report(ids, result.diagnostics);
    const repaired = this.repair(result, base);
    if (repaired.length && report) {
      this.logger.error?.('agenda.planner.projection_invalid', { seriesId: ids.seriesId, repaired, errors: (this.check(result.unrepaired).errors ?? []).slice(0, 5) });
    }
    const { unrepaired, ...shown } = result;
    return { ...shown, repaired, legacy };
  }

  /**
   * Makes `result.program` one the contract accepts, in place: refused rows are
   * the base's again (or dropped), and a program still refused is the base.
   * `result.unrepaired` keeps what was projected. → what was repaired.
   */
  repair(result, base) {
    result.unrepaired = result.program;
    const first = this.check(result.program);
    if (first.valid) return [];
    const program = structuredClone(result.program);
    const rowIds = [...new Set((first.errors ?? []).map((error) => /^rows\.([^.]+)/.exec(error.field ?? '')?.[1]).filter(Boolean))];
    const others = (first.errors ?? []).filter((error) => !/^rows\./.test(error.field ?? ''));
    const repaired = [];
    if (!others.length) {
      for (const rowId of rowIds) {
        if (base.rows?.[rowId]) {
          program.rows[rowId] = structuredClone(base.rows[rowId]);
          repaired.push({ rowId, as: 'base_row' });
        } else {
          delete program.rows[rowId];
          for (const section of program.sections ?? []) section.rows = section.rows.filter((id) => id !== rowId);
          repaired.push({ rowId, as: 'left_out' });
        }
      }
      if (this.check(program).valid) {
        result.program = program;
        return repaired;
      }
    }
    result.program = structuredClone(base);
    return [{ rowId: null, as: 'base_program' }];
  }

  /**
   * ApplyCommands' `beforeCommit` under `planner: series`: refuses (409
   * `projection_invalid`) an op after which the program could not show what the
   * series says: a row it would have to repair, or a setup or defaults it could
   * not project (`setup_not_projected`, `defaults_not_projected`), that it did
   * not before. Compared row by row and item by item, so a series already being
   * repaired still refuses a second row breaking; an op may always mend.
   */
  async checkPending({ householdId, seriesId, series, occurrences }) {
    if (!this.active()) return;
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

  /** The day after the last held meeting (held history or closed date file), or null. */
  async firstOpenDate(ids) {
    const history = await this.store.readHistory(ids);
    const closed = await this.occurrences.listClosed({ householdId: ids.householdId, seriesId: ids.seriesId, invalid: [] });
    const dates = [
      ...Object.keys(history?.held ?? {}),
      ...closed.filter((occurrence) => occurrence.origin !== 'extra').map((occurrence) => occurrence.id.date),
    ].sort();
    const last = dates.at(-1);
    return last ? LocalDate.parse(last).addDays(1).toString() : null;
  }

  async readProgram(ids) {
    if (!this.active()) return this.store.readProgram(ids);
    const projected = await this.project(ids);
    if (!projected) return this.store.readProgram(ids);
    return { document: projected.program, projected: true };
  }

  async readSeries(ids) {
    const found = await this.store.readSeries(ids);
    if (!this.active() || found?.document?.schema !== PROGRAM_SERIES) return found;
    const projected = await this.project(ids);
    if (!projected) return found;
    return { ...found, document: { ...found.document, calendar: projected.calendar } };
  }

  async writeProgram(input) {
    if (this.active()) throw plannerSeriesRefusal();
    return this.store.writeProgram(input);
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
