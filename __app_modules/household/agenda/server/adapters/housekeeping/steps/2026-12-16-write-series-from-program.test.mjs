import { afterEach, expect, it } from 'vitest';
import yaml from 'js-yaml';
import step from './2026-12-16-write-series-from-program.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';
import { OccurrenceId } from '../../../domain/ids.mjs';
import { Occurrence } from '../../../domain/entities/Occurrence.mjs';
import { goldenProgram, goldenSeries } from '../../../testing/__fixtures__/goldenProgram.mjs';

let h;
afterEach(() => h?.cleanup());

const itemTypes = {
  legacyParameters: ({ itemType, settings, keyMap }) => ({ itemType: itemType.id, schemaVersion: 2, item: { rounds: settings.rounds ?? 1 }, perParticipant: Object.keys(keyMap).length ? {} : {} }),
};

async function seeded() {
  h = await stepHarness(step, { withOccurrences: true, withSeriesModel: true, itemTypes });
  const program = goldenProgram();
  program.rows['row-game'].setup.settings = { rounds: 3 };
  h.write('series/series-a/series.yml', yaml.dump(goldenSeries()));
  h.write('series/series-a/program.yml', yaml.dump(program));
  // 2030-01-06 is held: its facts are the closed occurrences' business.
  h.write('series/series-a/history.yml', yaml.dump({ held: { '2030-01-06': { plan_id: 'x', rows: {} } } }));
  return h;
}

it('writes the series file and the date files of open dates with facts, and nothing else', async () => {
  await seeded();
  const result = await h.run();
  expect(result).toMatchObject({ outcome: 'done' });
  expect(result.written.sort()).toEqual(['series-a.yml', 'series-a/20300113.yml', 'series-a/20300120.yml', 'series-a/20300127.yml', 'series-a/20300203.yml'].sort());
  const series = await h.seriesModel.get({ householdId: 'h', seriesId: 'series-a' });
  expect(series.version).toBe(1);
  expect(series.canonicalItemId('row-game')).toBe('game');
  expect(series.item('game').defaults.toPlain()).toMatchObject({ itemType: 'item-type-a', schemaVersion: 2, item: { rounds: 3 } });
  const moved = await h.occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', '2030-02-03') });
  expect(moved.movedTo.toString()).toBe('2030-02-04');
  expect(moved.note).toBe('Monday this week');
  expect((await h.occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', '2030-01-27') })).status).toBe('skipped');
  // The held date's cell is not carried into a date file.
  expect(h.exists('series-a/20300106.yml')).toBe(false);
  // The legacy files are untouched.
  expect(yaml.load(h.read('series/series-a/program.yml')).revision).toBe(3);
});

it('an open date that has a file takes the program\'s facts over its own, archived; a second run writes nothing', async () => {
  await seeded();
  const launched = Occurrence.planned(OccurrenceId.of('series-a', '2030-01-13'));
  launched.markLaunched(new Date('2030-01-13T20:00:00Z'));
  launched.apply({ type: 'setDisplayStart', value: '18:30' });
  await h.occurrences.save({ householdId: 'h', occurrence: launched, expectedVersion: 0 });
  const first = await h.run();
  expect(first.written).not.toContain('series-a/20300113.yml');
  expect(first.rewritten).toEqual(['series-a/20300113.yml']);
  expect(first.archived).toEqual(['series-a/20300113.yml']);
  const merged = await h.occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') });
  expect(merged.launchedAt.toISOString()).toBe('2030-01-13T20:00:00.000Z');
  expect(merged.displayStart).toBe('18:30');
  expect(merged.presence.added).toEqual(['guest:guest-1']);
  const again = await h.run();
  expect(again).toMatchObject({ outcome: 'noop', written: [], rewritten: [] });
  expect(h.logs.filter((line) => line.event === 'agenda.housekeeping.skip').map((line) => line.data.reason)).toContain('series_file_exists');
});

it('reports what it could not carry', async () => {
  await seeded();
  const program = yaml.load(h.read('series/series-a/program.yml'));
  program.rows['row-hymn'].cells['2030-01-13'] = { input: 'hymn:2', title: 'Other' };
  h.write('series/series-a/program.yml', yaml.dump(program));
  await h.run();
  const skip = h.logs.find((line) => line.event === 'agenda.housekeeping.skip' && line.data.reason === 'not_carried');
  expect(skip.data.diagnostics).toEqual([{ code: 'cell_fields_dropped', rowId: 'row-hymn', date: '2030-01-13', fields: ['title'] }]);
});
