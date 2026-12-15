/**
 * Phase 8 cutover: the planner still edits the program, so after each edit
 * (and on every job pass) the series file and the open date files are brought
 * in step with it. The series file is rewritten from the program (its items
 * keep the slugs it already gave them, through its aliases); each open date
 * takes the program's facts over its own (`mergeProgramFacts`: the date's
 * one-off items, hidden items and display start stay). Closed dates are never
 * touched, nor is a bonus meeting (an extra): the program has no such date, so
 * all of a bonus is its own (Phase 9). Writes only what changed; returns what it wrote.
 *
 * Ports: `store` (the program store: readSeries, readProgram, readHistory),
 * `series` (ISeriesRepository), `occurrences` (IOccurrenceRepository),
 * `parametersOf` (optional: a binding's settings as item-type parameters).
 */
import { Series } from '../../domain/entities/Series.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { programToSeries, mergeProgramFacts } from '../../domain/services/programToSeries.mjs';
import { programCalendar } from '../../../portable/meetingDay.mjs';

const PROGRAM_SERIES = 'agenda-series/v2';
const keyOf = ({ householdId, seriesId }) => `${householdId}|${seriesId}`;

/**
 * Which series' last sync failed. Until a sync succeeds, the series files of
 * such a series may be behind the program, so its reads stand down to the
 * program (SeriesColumns). In memory: a restart syncs again on its first pass.
 */
export class SeriesSyncState {
  #failed = new Map();

  failed(ids, error) { this.#failed.set(keyOf(ids), { code: error?.code ?? null, message: error?.message ?? null }); }

  succeeded(ids) { this.#failed.delete(keyOf(ids)); }

  stoodDown(ids) { return this.#failed.has(keyOf(ids)); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class SyncSeriesFromProgram {
  /**
   * `serialization`: the per-series lane the date commands run in, so a sync and
   * a date command never interleave; `state`: where a failure is recorded.
   */
  constructor({ store, series, occurrences, parametersOf = null, logger = console, serialization = null, state = null }) {
    if (!store?.readProgram || !series?.get || !occurrences?.get) throw new Error('SyncSeriesFromProgram dependencies required');
    Object.assign(this, { store, series, occurrences, parametersOf, logger, serialization, state });
  }

  async execute(ids) {
    const lane = { householdId: ids.householdId, seriesId: ids.seriesId };
    try {
      const result = this.serialization ? await this.serialization.run(lane, () => this.sync(ids)) : await this.sync(ids);
      this.state?.succeeded(ids);
      return result;
    } catch (error) {
      this.state?.failed(ids, error);
      throw error;
    }
  }

  async sync(ids) {
    const legacy = (await this.store.readSeries(ids))?.document;
    const program = (await this.store.readProgram(ids))?.document;
    if (legacy?.schema !== PROGRAM_SERIES || !program) return { series: 'none', dates: [] };
    const history = await this.store.readHistory(ids);
    const lastHeld = Object.keys(history?.held ?? {}).sort().at(-1);
    const from = lastHeld ? LocalDate.parse(lastHeld).addDays(1).toString() : null;

    const stored = (await this.series.exists(ids)) ? await this.series.get(ids) : null;
    const keep = stored ? Object.fromEntries([
      ...Object.entries(stored.itemAliases ?? {}),
      ...stored.items.map((item) => [item.id.toString(), item.id.toString()]),
    ]) : {};
    const translated = programToSeries({
      series: { ...legacy, calendar: programCalendar(legacy.calendar, program) }, program, from, parametersOf: this.parametersOf, keep,
    });
    const next = Series.fromPlain(translated.series, { version: stored?.version ?? 0 });
    let seriesOutcome = 'same';
    if (!stored) {
      await this.series.save({ ...ids, series: next, expectedVersion: 0 });
      seriesOutcome = 'created';
    } else if (!same(stored.toPlain(), next.toPlain())) {
      await this.series.save({ ...ids, series: next, expectedVersion: stored.version });
      seriesOutcome = 'updated';
    }

    const dates = new Set(translated.occurrences.keys());
    for (const open of await this.occurrences.listOpen(ids)) {
      if (open.origin === 'extra') continue;
      const date = open.id.date;
      if (!from || date >= from) dates.add(date);
    }
    const written = [];
    for (const date of [...dates].sort()) {
      const facts = translated.occurrences.get(date) ?? null;
      const current = await this.occurrences.get({ householdId: ids.householdId, occurrenceId: OccurrenceId.of(ids.seriesId, date) });
      if (current.isClosed || current.origin === 'extra') continue;
      const before = current.toPlain();
      const merged = current.version === 0 ? facts : mergeProgramFacts(before, facts);
      if (!merged || same(merged, before)) continue;
      await this.occurrences.save({ householdId: ids.householdId, occurrence: Occurrence.fromPlain(merged, { version: current.version }), expectedVersion: current.version });
      written.push(date);
    }
    if (seriesOutcome !== 'same' || written.length) {
      this.logger.info?.('agenda.series.synced', { seriesId: ids.seriesId, series: seriesOutcome, dates: written });
    }
    return { series: seriesOutcome, dates: written };
  }
}
