import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { SyncSeriesFromProgram } from './SyncSeriesFromProgram.mjs';
import { YamlSeriesRepository } from '../../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../../adapters/yaml/YamlOccurrenceRepository.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';

const ids = { householdId: 'h', seriesId: 'series-a' };
let home;
let program;
let history;
let series;
let occurrences;
let logs;
let sync;
const date = (d) => occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', d) });

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-sync-'));
  program = goldenProgram();
  history = { held: { '2030-01-06': { plan_id: 'x', rows: {} } } };
  series = new YamlSeriesRepository({ pathForHousehold: () => home });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold: () => home });
  logs = [];
  const store = {
    readSeries: async () => ({ document: goldenSeries() }),
    readProgram: async () => ({ document: program }),
    readHistory: async () => history,
  };
  sync = new SyncSeriesFromProgram({ store, series, occurrences, logger: { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }) } });
});
afterEach(() => deleteDir(home));

describe('SyncSeriesFromProgram', () => {
  it('writes the series and the open dates the program has facts for; again, nothing', async () => {
    const first = await sync.execute(ids);
    expect(first).toMatchObject({ series: 'created' });
    expect(first.dates.sort()).toEqual(['2030-01-13', '2030-01-20', '2030-01-27', '2030-02-03']);
    expect(await sync.execute(ids)).toEqual({ series: 'same', dates: [] });
  });

  it('a program edit reaches the series file and the date files, and keeps what only a date has', async () => {
    await sync.execute(ids);
    const stored = await date('2030-01-20');
    stored.apply({ type: 'setDisplayStart', value: '18:30' });
    await occurrences.save({ householdId: 'h', occurrence: stored, expectedVersion: stored.version });
    program.rows['row-game'].title = 'Renamed game';
    program.occurrences['2030-01-20'] = { skipped: true };
    const result = await sync.execute(ids);
    expect(result).toMatchObject({ series: 'updated', dates: ['2030-01-20'] });
    const now = await series.get(ids);
    expect(now.item('game').title).toBe('Renamed game');
    const merged = await date('2030-01-20');
    expect(merged.status).toBe('skipped');
    expect(merged.displayStart).toBe('18:30');
    expect(logs.filter((line) => line.event === 'agenda.series.synced')).toHaveLength(2);
  });

  it('a fact the program dropped leaves the date', async () => {
    await sync.execute(ids);
    delete program.occurrences['2030-01-27'];
    const result = await sync.execute(ids);
    expect(result.dates).toEqual(['2030-01-27']);
    expect((await date('2030-01-27')).status).toBe('planned');
  });
});
