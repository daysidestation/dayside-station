/**
 * Phase 8 data step: write each program series as the series model,
 * `agendas/<series>.yml` (a versioned Series), plus one date file per open
 * date that has facts of its own (a skip, a move, a note, someone away or
 * added, a value chosen for an item), from `series/<s>/series.yml` and
 * `program.yml` through `programToSeries` (rows to slug items with the old
 * ids as aliases, rules, availability, people as refs, cells as selections).
 * Item settings become default parameters through the item types
 * (`ctx.itemTypes.legacyParameters`), stamped with the item type and its
 * schema version.
 *
 * A series that already has its file is left as it is and logged. An open
 * date that already has a file (a launched date, or one a series command
 * wrote) takes the program's facts over its own (`mergeProgramFacts`: its
 * one-off items, hidden items and display start are kept), archived first; a
 * closed date is never touched. A second run writes nothing. Passed dates are
 * the closed occurrences' business: facts start the day after the last date
 * `history.yml` holds. What the translation cannot carry is logged per series
 * (`agenda.housekeeping.skip`, reason `not_carried`).
 *
 * Registered just before the flag step (Phase 8 cutover); from then on the
 * program job keeps both in step with every program edit (SyncSeriesFromProgram).
 */
import { Series } from '../../../domain/entities/Series.mjs';
import { Occurrence } from '../../../domain/entities/Occurrence.mjs';
import { OccurrenceId, isSeriesId } from '../../../domain/ids.mjs';
import { LocalDate } from '../../../domain/value-objects/LocalDate.mjs';
import { programToSeries, mergeProgramFacts } from '../../../domain/services/programToSeries.mjs';
import { programCalendar } from '../../../../portable/meetingDay.mjs';

const PROGRAM_SERIES = 'agenda-series/v2';

/** The first date whose facts are still open: the day after the last held one. */
function firstOpenDate(history) {
  const last = Object.keys(history?.held ?? {}).sort().at(-1);
  return last ? LocalDate.parse(last).addDays(1).toString() : null;
}

async function writeSeries(ctx, seriesId) {
  const base = ['series', seriesId];
  const legacy = ctx.readYaml([...base, 'series.yml'].join('/'));
  if (legacy?.schema !== PROGRAM_SERIES) return;
  const program = ctx.readYaml([...base, 'program.yml'].join('/'));
  if (!program) return;
  const history = ctx.readYaml([...base, 'history.yml'].join('/'));
  const parametersOf = typeof ctx.itemTypes?.legacyParameters === 'function' ? (input) => ctx.itemTypes.legacyParameters(input) : null;
  const translated = programToSeries({
    series: { ...legacy, calendar: programCalendar(legacy.calendar, program) },
    program,
    from: firstOpenDate(history),
    parametersOf,
  });
  if (translated.diagnostics.length) {
    ctx.skip(`series/${seriesId}/program.yml`, 'not_carried', { seriesId, diagnostics: translated.diagnostics });
  }
  const series = Series.fromPlain(translated.series);
  if (await ctx.seriesModel.exists(seriesId)) {
    ctx.skip(`${seriesId}.yml`, 'series_file_exists', { seriesId });
  } else {
    await ctx.seriesModel.create(series);
  }
  for (const [date, plain] of translated.occurrences) {
    const id = OccurrenceId.of(seriesId, date);
    const stored = await ctx.occurrences.get(id);
    if (stored.version === 0) {
      await ctx.occurrences.create(Occurrence.fromPlain(plain));
      continue;
    }
    if (stored.isClosed) {
      ctx.skip(`${seriesId}/${id.fileStem()}.yml`, 'date_closed', { seriesId, date });
      continue;
    }
    const merged = mergeProgramFacts(stored.toPlain(), plain);
    if (JSON.stringify(merged) === JSON.stringify(stored.toPlain())) continue;
    await ctx.occurrences.update(Occurrence.fromPlain(merged, { version: stored.version }));
  }
}

export default {
  id: '2026-12-16-write-series-from-program',
  describe: 'Write each program series as a series file plus the date files of its open dates',
  async run(ctx) {
    if (!ctx.seriesModel || !ctx.occurrences) throw Object.assign(new Error('The series and occurrence repositories are not wired'), { code: 'feature_unavailable' });
    for (const { name, directory } of ctx.list('series')) {
      if (directory && isSeriesId(name)) await writeSeries(ctx, name);
    }
    return { outcome: 'noop' };
  },
};
