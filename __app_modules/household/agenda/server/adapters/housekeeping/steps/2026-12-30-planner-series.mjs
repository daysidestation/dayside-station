/**
 * Phase 10 cutover: `agendas/config.yml` gets `planner: series`, so the
 * series files become the planner's source and the program is no longer
 * written (it is read as the series says it; SeriesProgramView).
 *
 * Only once open and held dates are read from the series and the closed
 * files (`materializer: series`, `held_reads: closed`), and only once every
 * program series' files say what its program says: the series file is what
 * the program translates to (under the slugs it already gave), and each open
 * date file holds the program's facts for it. That is the last sync: every
 * program edit and every job pass syncs, so this checks rather than writes. A
 * series behind its program (a failed sync) leaves the step `pending` until
 * the job's next sync brings it in step. The rest of the file, comments
 * included, is kept, and the file is archived first; a second run writes
 * nothing. The rollback is the admin action `settings/planner` with
 * `program`, which rebuilds the program from the series files first.
 *
 * Registered in Phase 10's PR 1b, with the planner that sends series commands.
 */
import { Series } from '../../../domain/entities/Series.mjs';
import { OccurrenceId, isSeriesId } from '../../../domain/ids.mjs';
import { LocalDate } from '../../../domain/value-objects/LocalDate.mjs';
import { programToSeries, mergeProgramFacts } from '../../../domain/services/programToSeries.mjs';
import { programCalendar } from '../../../../portable/meetingDay.mjs';

const CONFIG = 'config.yml';
const PROGRAM_SERIES = 'agenda-series/v2';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function firstOpenDate(history) {
  const last = Object.keys(history?.held ?? {}).sort().at(-1);
  return last ? LocalDate.parse(last).addDays(1).toString() : null;
}

/** Why a series' files do not yet say what its program says, or null when they do. */
async function behind(ctx, seriesId) {
  const base = ['series', seriesId];
  const legacy = ctx.readYaml([...base, 'series.yml'].join('/'));
  const program = ctx.readYaml([...base, 'program.yml'].join('/'));
  if (legacy?.schema !== PROGRAM_SERIES || !program || legacy.status !== 'active') return null;
  if (!await ctx.seriesModel.exists(seriesId)) return 'no_series_file';
  const stored = await ctx.seriesModel.get(seriesId);
  const keep = Object.fromEntries([
    ...Object.entries(stored.itemAliases ?? {}),
    ...stored.items.map((item) => [item.id.toString(), item.id.toString()]),
  ]);
  const parametersOf = typeof ctx.itemTypes?.legacyParameters === 'function' ? (input) => ctx.itemTypes.legacyParameters(input) : null;
  const translated = programToSeries({
    series: { ...legacy, calendar: programCalendar(legacy.calendar, program) },
    program,
    from: firstOpenDate(ctx.readYaml([...base, 'history.yml'].join('/'))),
    parametersOf,
    keep,
  });
  if (!same(Series.fromPlain(translated.series).toPlain(), stored.toPlain())) return 'series_behind_program';
  for (const [date, facts] of translated.occurrences) {
    const current = await ctx.occurrences.get(OccurrenceId.of(seriesId, date));
    if (current.isClosed) continue;
    const plain = current.toPlain();
    const expected = current.version === 0 ? facts : mergeProgramFacts(plain, facts);
    if (!same(expected, plain)) return 'date_behind_program';
  }
  return null;
}

export default {
  id: '2026-12-30-planner-series',
  describe: 'Make the series files the planner\'s source (agenda.planner: series)',
  async run(ctx) {
    if (!ctx.exists(CONFIG)) {
      ctx.skip(CONFIG, 'no_agenda_config');
      return { outcome: 'noop' };
    }
    const config = ctx.readYaml(CONFIG) ?? {};
    if (config.planner === 'series') return { outcome: 'noop' };
    if (config.materializer !== 'series' || config.held_reads !== 'closed') {
      ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, path: CONFIG, reason: 'series_reads_off' });
      return { outcome: 'pending', reason: 'series_reads_off' };
    }
    if (!ctx.seriesModel || !ctx.occurrences) throw Object.assign(new Error('The series and occurrence repositories are not wired'), { code: 'feature_unavailable' });
    for (const { name, directory } of ctx.list('series')) {
      if (!directory || !isSeriesId(name)) continue;
      const reason = await behind(ctx, name);
      if (reason) {
        ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, path: `series/${name}/program.yml`, seriesId: name, reason });
        return { outcome: 'pending', reason };
      }
    }
    ctx.setYamlKey(CONFIG, 'planner', 'series');
    return { outcome: 'noop' };
  },
};
