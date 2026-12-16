/**
 * The planner on the series (Phase 10): under `planner: series` the series
 * files are the source. The program is read as the series says it
 * (SeriesProgramView) and never written; the planner table and the written
 * lists read exactly as before the switch, and a change made to the series
 * (an item, a section, a date's skip or pick) reaches both.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { SeriesProgramView } from './SeriesProgramView.mjs';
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
let planner;
let seriesModel;
let raw;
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
  raw = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  flag = 'legacy';
  planner = 'program';
  seriesModel = new YamlSeriesRepository({ pathForHousehold: () => dir });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold: () => dir });
  store = new SeriesProgramView({ store: raw, series: seriesModel, occurrences, planner: () => planner, logger }).wrap();
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer: () => flag, logger });
  const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences, logger });
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger, seriesColumns });
  service = new AgendaProgramService({
    store, writer, clock, logger, occurrenceComparison: new CompareOccurrences({ logger }),
    syncSeries: (input) => (flag === 'series' && planner === 'program' ? sync.execute(input) : null),
    planner: () => planner,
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

const programBytes = () => readFileSync(path.join(seriesDir(), 'program.yml'), 'utf8');
const withoutTokens = (table) => {
  // Under `planner: series` the table carries no revision and no ETag, and says which planner it is and each row's item.
  const { revision, planner: _planner, itemIds, series: { etag, ...seriesFields }, program: shown, ...rest } = table;
  return { ...rest, series: seriesFields };
};
async function onSeries() {
  await setUp();
  flag = 'series';
  await service.syncFromProgram(ids);
  await service.keepCurrent(ids);
}
const saveSeries = async (...commands) => {
  const aggregate = await seriesModel.get(ids);
  for (const command of commands) aggregate.apply(command, { today: { toString: () => '2030-01-03', compare: () => 1 } });
  await seriesModel.save({ ...ids, series: aggregate, expectedVersion: aggregate.version });
};

describe('the planner on the series', () => {
  it('reads the table and writes the lists exactly as before the switch, and never writes the program', async () => {
    await onSeries();
    const before = await service.table({ ...ids, from: '2030-01-06', count: 5 });
    const list = readFileSync(listFile('2030-01-06'), 'utf8');
    const bytes = programBytes();
    planner = 'series';
    const after = await service.table({ ...ids, from: '2030-01-06', count: 5 });
    expect(withoutTokens(after)).toEqual(withoutTokens(before));
    expect(after.program).toEqual((({ revision, ...rest }) => rest)(before.program));
    await service.keepCurrent(ids);
    expect(readFileSync(listFile('2030-01-06'), 'utf8')).toBe(list);
    expect(programBytes()).toBe(bytes);
    expect(events('agenda.planner.not_projected')).toEqual([]);
    expect(events('agenda.occurrence.series_read_failed')).toEqual([]);
  });

  it('a series item retitled, added or moved reaches the table and the written list; the program file stays', async () => {
    await onSeries();
    const bytes = programBytes();
    planner = 'series';
    await saveSeries(
      { type: 'changeItem', itemId: 'item-a', change: { title: 'First thing' } },
      { type: 'addItem', item: { title: 'Story', target: 'book:1', action: 'Play', availability: { span: { from: '2030-01-06' } } }, placement: { section: 'main', after: 'start' } },
    );
    await service.rewriteLists(ids);
    const [tonight] = (await service.table({ ...ids, from: '2030-01-06', count: 2 })).columns;
    expect(tonight.rows.map((row) => row.rowId)).toEqual(['story', 'a', 'r', 'p']);
    expect(titles(written())).toEqual(['Story', 'First thing', 'Turn', 'Pick']);
    expect(programBytes()).toBe(bytes);
  });

  it('a date skipped and a pick made in the date files show in the table', async () => {
    await onSeries();
    planner = 'series';
    await change('2030-01-13', { type: 'skip' });
    await change('2030-01-20', { type: 'changeItem', itemId: 'pick', change: { selection: { value: 'song:9', mode: 'carry' } } });
    const columns = (await service.table({ ...ids, from: '2030-01-06', count: 4 })).columns;
    expect(columns.find((column) => column.date === '2030-01-13').skipped).toBe(true);
    expect(columns.find((column) => column.date === '2030-01-20').rows.find((row) => row.rowId === 'p').item.input).toBe('song:9');
  });

  it('refuses the planner\'s program commands, their undo and the old meeting-day route (planner_series)', async () => {
    await onSeries();
    planner = 'series';
    const command = { op_id: 'op-1', type: 'set-cell', row: 'p', date: '2030-01-13', value: { input: 'song:9' } };
    await expect(service.applyCommands({ ...ids, commands: [command] })).rejects.toMatchObject({ code: 'planner_series' });
    await expect(service.undo({ ...ids, opId: 'op-0', undoOpId: 'op-0:undo' })).rejects.toMatchObject({ code: 'planner_series' });
    await expect(service.changeMeetingDay({ ...ids, meetingDay: 'monday', expectedEtag: '"x"' })).rejects.toMatchObject({ code: 'planner_series' });
  });

  it('an item left with no dates still reads (a row with `on: []`); a row the contract refuses reads as the base row, logged', async () => {
    await onSeries();
    planner = 'series';
    await saveSeries({ type: 'changeItem', itemId: 'item-a', change: { availability: { on: [] } } });
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(table.program.rows.a.on).toEqual([]);
    const view = new SeriesProgramView({ store: raw, series: seriesModel, occurrences, planner: () => 'series', logger });
    // Refuses the projected row a (no dates) and nothing else: the read is never refused, it shows the base row.
    view.check = (document) => (document.rows?.a?.on?.length === 0
      ? { valid: false, errors: [{ field: 'rows.a.on', message: 'broken' }] }
      : { valid: true, errors: [] });
    const read = await view.readProgram(ids);
    expect(read.document.rows.a.on).toBeUndefined();
    expect(events('agenda.planner.projection_invalid')).toHaveLength(1);
    expect(events('agenda.planner.projection_invalid')[0].data).toMatchObject({ repaired: [{ rowId: 'a', as: 'base_row' }] });
  });
});

