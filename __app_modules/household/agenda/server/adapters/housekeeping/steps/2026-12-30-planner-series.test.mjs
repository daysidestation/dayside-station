import { afterEach, expect, it } from 'vitest';
import yaml from 'js-yaml';
import path from 'node:path';
import step from './2026-12-30-planner-series.mjs';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';
import { programToSeries } from '../../../domain/services/programToSeries.mjs';
import { Series } from '../../../domain/entities/Series.mjs';
import { Occurrence } from '../../../domain/entities/Occurrence.mjs';
import { goldenProgram, goldenSeries } from '../../../testing/__fixtures__/goldenProgram.mjs';

let h;
afterEach(() => h?.cleanup());

const ON = '# agenda settings\nenabled: true\nmaterializer: series\nheld_reads: closed\n';
const FROM = '2030-01-13';

let at = new Date('2030-01-12T10:00:00Z');
async function seriesWritten({ config = ON, program = goldenProgram() } = {}) {
  h = await stepHarness(step, { withOccurrences: true, withSeriesModel: true, clock: () => at });
  h.write('config.yml', config);
  h.write('series/series-a/series.yml', yaml.dump(goldenSeries()));
  h.write('series/series-a/program.yml', yaml.dump(program));
  h.write('series/series-a/history.yml', yaml.dump({ held: { '2030-01-06': { plan_id: 'x', rows: {} } } }));
  const translated = programToSeries({ series: goldenSeries(), program: goldenProgram(), from: FROM });
  await h.seriesModel.save({ householdId: 'h', series: Series.fromPlain(translated.series), expectedVersion: 0 });
  for (const plain of translated.occurrences.values()) {
    await h.occurrences.save({ householdId: 'h', occurrence: Occurrence.fromPlain(plain), expectedVersion: 0 });
  }
}

it('sets the planner to the series once the series files say what the program says; a second run writes nothing', async () => {
  await seriesWritten();
  const first = await h.run();
  expect(first).toMatchObject({ outcome: 'done', rewritten: ['config.yml'], archived: ['config.yml'] });
  expect(h.read('config.yml')).toBe(`${ON}planner: series\n`);
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [] });
});

it('waits while a series is behind its program (a failed sync), and while the series reads are off', async () => {
  const program = goldenProgram();
  program.rows['row-game'].title = 'Renamed since';
  await seriesWritten({ program });
  expect(await h.run()).toMatchObject({ outcome: 'pending' });
  expect(h.logs.some((line) => line.data?.reason === 'series_behind_program')).toBe(true);
  expect(h.read('config.yml')).toBe(ON);
  await seriesWritten({ config: '# agenda settings\nenabled: true\nmaterializer: series\n' });
  expect(await h.run()).toMatchObject({ outcome: 'pending' });
  expect(h.read('config.yml')).not.toContain('planner');
});

it('waits while a date file is behind its program', async () => {
  const program = goldenProgram();
  program.occurrences['2030-02-10'] = { skipped: true };
  await seriesWritten({ program });
  expect(await h.run()).toMatchObject({ outcome: 'pending' });
  expect(h.logs.some((line) => line.data?.reason === 'date_behind_program')).toBe(true);
});

it('is registered after the held read switch it waits for', async () => {
  const { housekeepingSteps } = await import('./index.mjs');
  const ids = housekeepingSteps.map((entry) => entry.id);
  // Later steps may follow it (the list is append only); what matters is what it waits for.
  expect(ids).toContain('2026-12-30-planner-series');
  expect(ids.indexOf('2026-12-30-planner-series')).toBeGreaterThan(ids.indexOf('2026-12-23-held-reads-closed'));
  expect(ids.indexOf('2026-12-30-planner-series')).toBeGreaterThan(ids.indexOf('2026-12-16-materializer-series'));
});

it('leaves an already-switched household alone, archiving nothing', async () => {
  await seriesWritten({ config: `${ON}planner: series\n` });
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [], archived: [] });
});

it('a cutover that keeps waiting warns once, with its reason, after an hour', async () => {
  const program = goldenProgram();
  program.rows['row-game'].title = 'Renamed since';
  await seriesWritten({ program });
  const lines = [];
  const logger = { info() {}, error() {}, warn: (event, data) => lines.push({ event, data }) };
  // Pass after pass on one ledger, as the job runs them.
  const pass = (iso) => {
    at = new Date(iso);
    return new YamlAgendaHousekeeping({
      pathForHousehold: () => path.dirname(h.root), steps: [step], logger, occurrences: h.occurrences, seriesModel: h.seriesModel, clock: () => at,
    }).runPending({ householdId: 'h' });
  };
  expect((await pass('2030-01-12T10:00:00Z')).ran[0]).toMatchObject({ outcome: 'pending' });
  await pass('2030-01-12T10:45:00Z');
  expect(lines).toEqual([]);
  await pass('2030-01-12T11:01:00Z');
  await pass('2030-01-12T11:16:00Z');
  expect(lines).toEqual([{ event: 'agenda.housekeeping.still_pending', data: { stepId: '2026-12-30-planner-series', since: '2030-01-12T10:00:00.000Z', reason: 'series_behind_program' } }]);
});
