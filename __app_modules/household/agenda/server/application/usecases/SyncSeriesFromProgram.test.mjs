import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { SyncSeriesFromProgram, SeriesSyncState } from './SyncSeriesFromProgram.mjs';
import { YamlSeriesRepository } from '../../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../../adapters/yaml/YamlOccurrenceRepository.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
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

  it('never touches a bonus meeting: the program has no such date (Phase 9)', async () => {
    await sync.execute(ids);
    const wednesday = Occurrence.extra(OccurrenceId.of('series-a', '2030-01-16'), { basis: 'empty' });
    wednesday.apply({ type: 'skip' });
    wednesday.apply({ type: 'setNote', value: 'Kept' });
    await occurrences.save({ householdId: 'h', occurrence: wednesday, expectedVersion: 0 });
    const sameDay = Occurrence.extra(OccurrenceId.of('series-a', '2030-01-20', 1));
    await occurrences.save({ householdId: 'h', occurrence: sameDay, expectedVersion: 0 });
    program.occurrences['2030-01-16'] = { note: 'Program note' };
    program.occurrences['2030-01-20'] = { skipped: true };
    await sync.execute(ids);
    expect((await date('2030-01-16')).toPlain()).toEqual({ id: 'series-a/2030-01-16', origin: 'extra', basis: 'empty', status: 'skipped', note: 'Kept' });
    const second = await occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', '2030-01-20', 1) });
    expect(second.status).toBe('planned');
    expect((await date('2030-01-20')).status).toBe('skipped');
  });

  it('a fact the program dropped leaves the date', async () => {
    await sync.execute(ids);
    delete program.occurrences['2030-01-27'];
    const result = await sync.execute(ids);
    expect(result.dates).toEqual(['2030-01-27']);
    expect((await date('2030-01-27')).status).toBe('planned');
  });

  it('runs in the series lane the date commands run in', async () => {
    const lanes = [];
    const serialization = { run: (key, work) => { lanes.push(key); return work(); } };
    const store = { readSeries: async () => ({ document: goldenSeries() }), readProgram: async () => ({ document: program }), readHistory: async () => history };
    await new SyncSeriesFromProgram({ store, series, occurrences, serialization, logger: {} }).execute(ids);
    expect(lanes).toEqual([ids]);
  });

  it('a failed sync marks the series stood down until a sync succeeds', async () => {
    const state = new SeriesSyncState();
    const store = { readSeries: async () => ({ document: goldenSeries() }), readProgram: async () => ({ document: program }), readHistory: async () => history };
    const synced = new SyncSeriesFromProgram({ store, series, occurrences, state, logger: {} });
    const good = program.sections[0].uid;
    program.sections[0].uid = 'not a section id';
    await expect(synced.execute(ids)).rejects.toBeTruthy();
    expect(state.stoodDown(ids)).toBe(true);
    program.sections[0].uid = good;
    await synced.execute(ids);
    expect(state.stoodDown(ids)).toBe(false);
  });
});
