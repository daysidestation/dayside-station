/**
 * The cutover (Phase 8): under the materializer flag `series` the planner and
 * the written lists read open dates from the series files, which follow every
 * program edit. With nothing but the program they read exactly as before; a
 * date's own items, hidden items and start time show on that date only.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { AgendaProgramService } from './AgendaProgramService.mjs';
import { CompareOccurrences } from './usecases/CompareOccurrences.mjs';
import { SeriesColumns } from './usecases/SeriesColumns.mjs';
import { SyncSeriesFromProgram } from './usecases/SyncSeriesFromProgram.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { treeFingerprint } from '../testing/treeFingerprint.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const series = {
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-06', until: null };
const program = (extra = {}) => ({
  schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 1,
  people: [
    { id: 'p1', person: { kind: 'user', id: 'parent-1' } },
    { id: 'c1', person: { kind: 'user', id: 'child-1' }, away: ['2030-01-13'] },
    { id: 'g1', person: { kind: 'guest', id: 'guest-1' }, on: ['2030-01-20'] },
  ],
  sections: [{ uid: 'main', title: 'Main', rows: ['a', 'r', 'p'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open', image: '/media/a.png' }, rule: { kind: 'repeat' }, span },
    r: { title: 'Turn', item: {}, rule: { kind: 'rotate', over: 'people', value: 'turn:{person.id}' }, span, cells: { '2030-01-20': { input: 'turn:parent-1', once: true } } },
    p: { title: 'Pick', item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span, cells: { '2030-01-06': { input: 'song:4' } } },
  },
  occurrences: { '2030-01-27': { skipped: true } },
  ...extra,
});

const directory = { resolve: async () => ({ display: { name: 'Person', avatar: null }, active: true }) };
const sequenceSource = { sequence: async () => ({ ids: [], title: 'None' }) };
const logs = [];
const logger = {
  info: (event, data) => logs.push({ event, data }),
  warn: (event, data) => logs.push({ event, data }),
  error: (event, data) => logs.push({ event, data }),
  debug: () => {},
};
const events = (name) => logs.filter((entry) => entry.event === name);

let dir;
let now;
let store;
let service;
let flag;
let occurrences;
const clock = () => now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'series-a');
const listFile = (date) => path.join(seriesDir(), 'plans', writtenListFile(date));

async function setUp(document = program()) {
  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-side-by-side-'));
  logs.length = 0;
  now = new Date('2030-01-03T12:00:00Z');
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  flag = 'legacy';
  const seriesModel = new YamlSeriesRepository({ pathForHousehold: () => dir });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold: () => dir });
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer: () => flag, logger });
  const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences, logger });
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger, seriesColumns });
  service = new AgendaProgramService({
    store, writer, clock, logger, occurrenceComparison: new CompareOccurrences({ logger }),
    syncSeries: (input) => (flag === 'series' ? sync.execute(input) : null),
    dateChanges: async ({ date }) => [{ op_id: 'd1', at: '2099-01-01T00:00:00.000Z', type: 'hide', aggregate: `series-a/${date}`, target: { date } }],
    materializer: () => flag,
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const change = async (date, ...commands) => {
  const occurrence = await occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', date) });
  for (const command of commands) occurrence.apply(command);
  await occurrences.save({ householdId: 'home', occurrence, expectedVersion: occurrence.version });
};
const written = () => yaml.load(readFileSync(listFile('2030-01-06'), 'utf8'));
const titles = (plan) => plan.list.sections.flatMap((section) => section.items.map((item) => item.title));

describe('the cutover to the series files', () => {
  it('with nothing but the program, the planner and the written list read exactly as before', async () => {
    await setUp();
    const legacyTable = await service.table({ ...ids, from: '2030-01-06', count: 5 });
    await service.keepCurrent(ids);
    const legacyList = written();
    expect(legacyTable.dateChanges).toBe(false);
    flag = 'series';
    await service.syncFromProgram(ids);
    const seriesTable = await service.table({ ...ids, from: '2030-01-06', count: 5 });
    // Each open row also names its series item (what a date's own change is addressed to); nothing else differs.
    const withoutItemIds = (columns) => columns.map((column) => ({ ...column, rows: column.rows.map(({ itemId, ...row }) => row) }));
    expect(withoutItemIds(seriesTable.columns)).toEqual(legacyTable.columns);
    expect(legacyTable.columns.flatMap((column) => column.rows).some((row) => 'itemId' in row)).toBe(false);
    const open = seriesTable.columns.find((column) => !column.held && !column.skipped);
    expect(Object.fromEntries(open.rows.map((row) => [row.rowId, row.itemId]))).toEqual({ a: 'item-a', r: 'turn', p: 'pick' });
    // The planner offers a date's own changes only once the series files are read.
    expect(seriesTable.dateChanges).toBe(true);
    await service.keepCurrent(ids);
    expect(written()).toEqual(legacyList);
    expect(events('agenda.occurrence.series_read_failed')).toEqual([]);
  });

  it('a one-off item, a hidden item and a start time reach the planner and the written list of that date', async () => {
    await setUp();
    flag = 'series';
    await service.syncFromProgram(ids);
    await change('2030-01-06',
      { type: 'addItem', item: { title: 'Visitor talk', target: 'video:77', action: 'Play' } },
      { type: 'hide', itemId: 'item-a' },
      { type: 'setDisplayStart', value: '18:30' });
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    const [tonight, next] = table.columns;
    expect(tonight.displayStart).toBe('18:30');
    expect(tonight.rows.find((row) => row.rowId === 'a')).toMatchObject({ hidden: true, state: 'off', itemId: 'item-a' });
    expect(tonight.rows.find((row) => row.oneOff)).toMatchObject({ rowId: 'once-visitor-talk', itemId: 'once-visitor-talk', title: 'Visitor talk' });
    expect(next.rows.some((row) => row.oneOff || row.hidden)).toBe(false);
    await service.keepCurrent(ids);
    expect(titles(written())).toEqual(['Turn', 'Pick', 'Visitor talk']);
  });

  it('a planner edit reaches the series files and keeps what only the date has', async () => {
    await setUp();
    flag = 'series';
    await service.syncFromProgram(ids);
    await change('2030-01-13', { type: 'addItem', item: { title: 'Visitor talk', target: 'video:77' } });
    await service.applyCommands({ ...ids, commands: [{ op_id: 'op-1', type: 'set-cell', row: 'p', date: '2030-01-13', value: { input: 'song:9' } }] });
    const [, column] = (await service.table({ ...ids, from: '2030-01-06', count: 2 })).columns;
    expect(column.rows.find((row) => row.rowId === 'p').item.input).toBe('song:9');
    expect(column.rows.find((row) => row.oneOff).title).toBe('Visitor talk');
  });

  it('"Changes this week" lists a date\'s own changes beside the planner\'s, under the series flag only', async () => {
    await setUp();
    await service.applyCommands({ ...ids, commands: [{ op_id: 'op-1', type: 'set-cell', row: 'p', date: '2030-01-13', value: { input: 'song:9' } }] });
    expect((await service.readJournal({ ...ids, date: '2030-01-13', limit: 10 })).map((entry) => entry.op_id)).toEqual(['op-1']);
    flag = 'series';
    expect((await service.readJournal({ ...ids, date: '2030-01-13', limit: 10 })).map((entry) => entry.op_id)).toEqual(['d1', 'op-1']);
  });
});
