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
  constructor({ store, series, occurrences, planner, parametersOf = null, settingsOf = null, logger = console }) {
    if (!store?.readProgram || !series?.get || !occurrences?.listOpen || typeof planner !== 'function') {
      throw new Error('SeriesProgramView dependencies required');
    }
    Object.assign(this, { store, series, occurrences, planner, parametersOf, settingsOf, logger });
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

  /** `{program, calendar, diagnostics}` for a series, or null when it has no program or no series file. */
  async project(ids) {
    const legacy = (await this.store.readSeries(ids))?.document;
    const base = (await this.store.readProgram(ids))?.document;
    if (legacy?.schema !== PROGRAM_SERIES || !base) return null;
    if (!await this.series.exists(ids)) return null;
    const aggregate = await this.series.get(ids);
    const from = await this.firstOpenDate(ids);
    const open = (await this.occurrences.listOpen({ householdId: ids.householdId, seriesId: ids.seriesId }))
      .filter((occurrence) => occurrence.origin !== 'extra' && (!from || occurrence.id.date >= from))
      .map((occurrence) => occurrence.toPlain());
    const result = projectProgram({
      legacy: { ...legacy, calendar: programCalendar(legacy.calendar, base) },
      base, series: aggregate.toPlain(), dates: open, from, parametersOf: this.parametersOf, settingsOf: this.settingsOf,
      isMeeting: (date) => aggregate.recurrence.produces(date),
    });
    this.report(ids, result.diagnostics);
    const validation = this.check(result.program);
    if (!validation.valid) {
      this.logger.error?.('agenda.planner.projection_invalid', { seriesId: ids.seriesId, errors: (validation.errors ?? []).slice(0, 5) });
      throw Object.assign(new Error('The series files say a program the planner cannot show'), { code: 'projection_invalid' });
    }
    return { ...result, legacy };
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
