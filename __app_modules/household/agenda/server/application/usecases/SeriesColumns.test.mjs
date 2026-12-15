import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { SeriesColumns } from './SeriesColumns.mjs';
import { SyncSeriesFromProgram, SeriesSyncState } from './SyncSeriesFromProgram.mjs';
import { YamlSeriesRepository } from '../../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../../adapters/yaml/YamlOccurrenceRepository.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { HeldRecord } from '../../domain/entities/HeldRecord.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { resolveTable } from '../../../portable/resolveTable.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';

const ids = { householdId: 'h', seriesId: 'series-a' };
const DATES = ['2030-01-13', '2030-01-20', '2030-01-27', '2030-02-03'];
const SEQUENCES = { 'row-series': ['ep:1', 'ep:2', 'ep:3'] };
const HELD = { 'row-series': 'ep:1', 'row-hymn': 'hymn:3', 'row-spotlight': 'app:spotlight/parent-1', 'row-song': 'song:2', 'row-review': 'app:review' };

let home;
let occurrences;
let flag;
let logs;
let columns;
let syncState;
const program = goldenProgram();
const legacy = () => resolveTable({ program, dates: DATES, held: HELD, sequences: SEQUENCES });
const change = async (date, ...commands) => {
  const occurrence = await occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', date) });
  for (const command of commands) occurrence.apply(command);
  await occurrences.save({ householdId: 'h', occurrence, expectedVersion: occurrence.version });
};
const read = () => columns.overlay({ ids, program, columns: legacy(), held: HELD, sequences: SEQUENCES });

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-columns-'));
  const series = new YamlSeriesRepository({ pathForHousehold: () => home });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold: () => home });
  const store = { readSeries: async () => ({ document: goldenSeries() }), readProgram: async () => ({ document: program }), readHistory: async () => ({ held: { '2030-01-06': {} } }) };
  await new SyncSeriesFromProgram({ store, series, occurrences, logger: {} }).execute(ids);
  flag = 'series';
  logs = [];
  syncState = new SeriesSyncState();
  columns = new SeriesColumns({ series, occurrences, materializer: () => flag, syncState, logger: { warn: (event, data) => logs.push({ event, data }) } });
});
afterEach(() => deleteDir(home));

describe('SeriesColumns: the open dates read from the series files', () => {
  // Each row of an open column also names its series item; otherwise the read is the legacy table's.
  const withoutItemIds = (columns) => columns.map((column) => ({ ...column, rows: column.rows.map(({ itemId, ...row }) => row) }));

  it('with nothing but the program, reads exactly as the legacy table (each row naming its series item)', async () => {
    const columns = await read();
    expect(withoutItemIds(columns)).toEqual(legacy());
    expect(columns.every((column) => column.rows.every((row) => typeof row.itemId === 'string'))).toBe(true);
    expect(columns[0].rows.find((row) => row.rowId === 'row-song').itemId).toBe('song');
  });

  it('a one-off item, a hidden item and a start time show on their date only', async () => {
    await change('2030-01-20',
      { type: 'addItem', item: { title: 'Visitor talk', target: 'video:77', action: 'Play' } },
      { type: 'hide', itemId: 'song' },
      { type: 'setDisplayStart', value: '18:30' });
    const [first, second] = await read();
    expect(withoutItemIds([first])).toEqual([legacy()[0]]);
    expect(second.displayStart).toBe('18:30');
    const song = second.rows.find((row) => row.rowId === 'row-song');
    expect(song).toMatchObject({ state: 'off', hidden: true, itemId: 'song' });
    const visitor = second.rows.find((row) => row.rowId === 'once-visitor-talk');
    expect(visitor).toMatchObject({ oneOff: true, itemId: 'once-visitor-talk', state: 'on', title: 'Visitor talk', item: { input: 'video:77', action: 'Play' }, section: expect.any(String) });
    expect(second.rows.at(-1).rowId).toBe('once-visitor-talk');
  });

  it('under the legacy flag, or when the series cannot be read, the legacy table is the answer (logged once)', async () => {
    await change('2030-01-20', { type: 'setDisplayStart', value: '18:30' });
    flag = 'legacy';
    expect(await read()).toEqual(legacy());
    flag = 'series';
    deleteDir(path.join(home, 'agendas'));
    await read();
    expect(await read()).toEqual(legacy());
    expect(logs.map((line) => line.event)).toEqual(['agenda.occurrence.series_read_failed']);
  });

  it('a series whose last sync failed stands down to the legacy table until a sync succeeds (logged once)', async () => {
    await change('2030-01-20', { type: 'setDisplayStart', value: '18:30' });
    syncState.failed(ids, Object.assign(new Error('changed meanwhile'), { code: 'stale_version' }));
    expect(await read()).toEqual(legacy());
    expect(await read()).toEqual(legacy());
    expect(logs.map((line) => line.event)).toEqual(['agenda.occurrence.series_stood_down']);
    syncState.succeeded(ids);
    expect((await read())[1].displayStart).toBe('18:30');
  });

  it('a closed date among the open columns keeps its legacy column; the others still read the series', async () => {
    await change('2030-01-20', { type: 'setDisplayStart', value: '18:30' });
    const closing = await occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') });
    closing.markLaunched(new Date('2030-01-13T20:00:00Z'));
    const on = LocalDate.parse('2030-01-14');
    const snapshot = HeldRecord.from({ heldAt: '2030-01-14T11:00:00.000Z', heldOn: on.toString(), heldLate: false, items: [], participants: [], played: {} });
    closing.close('held', { at: new Date('2030-01-14T11:00:00Z'), on, snapshot });
    await occurrences.save({ householdId: 'h', occurrence: closing, expectedVersion: closing.version });
    const [first, second] = await read();
    expect(first).toEqual(legacy()[0]);
    expect(second.displayStart).toBe('18:30');
  });

  it('a closed date that keeps its legacy column still steps the rotations, so a later open date is not one step behind', async () => {
    const closing = await occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') });
    closing.markLaunched(new Date('2030-01-13T20:00:00Z'));
    const on = LocalDate.parse('2030-01-14');
    const snapshot = HeldRecord.from({ heldAt: '2030-01-14T11:00:00.000Z', heldOn: on.toString(), heldLate: false, items: [], participants: [], played: {} });
    closing.close('held', { at: new Date('2030-01-14T11:00:00Z'), on, snapshot });
    await occurrences.save({ householdId: 'h', occurrence: closing, expectedVersion: closing.version });
    expect(withoutItemIds(await read())).toEqual(legacy());
  });
});

describe('SeriesColumns: bonus meetings (Phase 9)', () => {
  const withoutItemIds = (list) => list.map((column) => ({ ...column, rows: column.rows.map(({ itemId, ...row }) => row) }));
  const addBonus = async (date, { sequence = 0, basis = 'template', commands = [] } = {}) => {
    const bonus = Occurrence.extra(OccurrenceId.of('series-a', date, sequence), { basis });
    for (const command of commands) bonus.apply(command);
    await occurrences.save({ householdId: 'h', occurrence: bonus, expectedVersion: 0 });
    return bonus;
  };
  const withBonuses = (options = { through: '2030-02-03' }) => columns.overlay({ ids, program, columns: legacy(), held: HELD, sequences: SEQUENCES, bonuses: options });
  const value = (column, rowId) => column.rows.find((row) => row.rowId === rowId)?.item?.input;

  it('a template bonus between two dates is its own column, under the planner\'s rows, and walks the rotation on', async () => {
    await addBonus('2030-01-16');
    const read = await withBonuses();
    expect(read.map((column) => column.occurrenceId ?? column.date)).toEqual(['2030-01-13', 'series-a/2030-01-16', '2030-01-20', '2030-01-27', '2030-02-03']);
    const bonus = read[1];
    expect(bonus).toMatchObject({ date: '2030-01-16', heldOn: '2030-01-16', bonus: true, basis: 'template', skipped: false });
    // Under the program's own row ids, so the written list puts each in its section with its setup.
    expect(bonus.rows.map((row) => row.rowId)).toEqual(expect.arrayContaining(['row-song', 'row-spotlight']));
    expect(bonus.rows.every((row) => !row.oneOff)).toBe(true);
    // 01-27 is skipped: the Sunday after the bonus reads what the next meeting would have read.
    const [, sunday, , nextMeeting] = legacy();
    expect(value(bonus, 'row-song')).toBe(value(sunday, 'row-song'));
    expect(value(read[2], 'row-song')).toBe(value(nextMeeting, 'row-song'));
    expect(value(read[2], 'row-song')).not.toBe(value(sunday, 'row-song'));
  });

  it('a same-day bonus is a second column on that date, keyed by its own id', async () => {
    await addBonus('2030-01-20', { sequence: 1 });
    const read = await withBonuses();
    const onDate = read.filter((column) => column.date === '2030-01-20');
    expect(onDate.map((column) => column.occurrenceId ?? null)).toEqual([null, 'series-a/2030-01-20-1']);
  });

  it('an empty bonus has only its own items; a cancelled one reads skipped', async () => {
    await addBonus('2030-01-16', { basis: 'empty', commands: [{ type: 'addItem', item: { title: 'Film', target: 'video:3', action: 'Play' } }] });
    await addBonus('2030-01-23', { commands: [{ type: 'skip' }] });
    const read = await withBonuses();
    const empty = read.find((column) => column.occurrenceId === 'series-a/2030-01-16');
    expect(empty.rows.map((row) => [row.rowId, row.oneOff, row.item.input])).toEqual([['once-film', true, 'video:3']]);
    expect(read.find((column) => column.occurrenceId === 'series-a/2030-01-23')).toMatchObject({ skipped: true, rows: [] });
    // An empty bonus walks no rotation.
    expect(withoutItemIds(read.filter((column) => !column.bonus))[1]).toEqual(legacy()[1]);
  });

  it('only bonuses in range, open, and only when asked for and under the series flag', async () => {
    await addBonus('2030-01-16');
    await addBonus('2030-02-06');
    expect((await withBonuses({ through: '2030-01-20' })).filter((column) => column.bonus).map((column) => column.date)).toEqual(['2030-01-16']);
    expect((await withBonuses({ from: '2030-01-17', through: '2030-03-01' })).filter((column) => column.bonus).map((column) => column.date)).toEqual(['2030-02-06']);
    expect((await read()).some((column) => column.bonus)).toBe(false);
    flag = 'legacy';
    expect(await withBonuses()).toEqual(legacy());
  });

  it('openBonuses lists each open bonus with the date it meets on and when it closes', async () => {
    await addBonus('2030-01-16', { commands: [{ type: 'setTitle', value: 'Party' }] });
    await addBonus('2030-01-20', { sequence: 1, commands: [{ type: 'skip' }] });
    expect(await columns.openBonuses(ids)).toEqual([
      { occurrenceId: 'series-a/2030-01-16', date: '2030-01-16', sequence: 0, heldOn: '2030-01-16', closesAt: new Date('2030-01-17T03:00:00Z'), skipped: false, title: 'Party' },
      { occurrenceId: 'series-a/2030-01-20-1', date: '2030-01-20', sequence: 1, heldOn: '2030-01-20', closesAt: new Date('2030-01-21T03:00:00Z'), skipped: true, title: null },
    ]);
    flag = 'legacy';
    expect(await columns.openBonuses(ids)).toEqual([]);
  });
});
