/**
 * The held read switch (Phase 9): under `held_reads: closed` the planner's held
 * values, held columns and cursors, and the list writer's, are read from the
 * closed date files. With a held history backfilled into closed files, the
 * planner reads the same table under either flag; a date that lapsed in the
 * date files reads as nothing held and moves no cursor.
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
import { HeldStateReader } from './heldHistory.mjs';
import { CompareHeldValues } from './usecases/CompareHeldValues.mjs';
import { SeriesColumns } from './usecases/SeriesColumns.mjs';
import { SyncSeriesFromProgram } from './usecases/SyncSeriesFromProgram.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import backfill from '../adapters/housekeeping/steps/2026-12-15-backfill-closed-occurrences.mjs';
import { CloseDueOccurrences } from './usecases/CloseDueOccurrences.mjs';
import { SeriesSerialization } from './SeriesSerialization.mjs';
import { WrittenListSchedule } from '../adapters/writtenList/WrittenListSchedule.mjs';
import { WrittenListContents, WrittenListPresentation } from '../adapters/writtenList/WrittenListContents.mjs';
import { launchActivity, knownPeople } from '../testing/occurrenceFakes.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const series = {
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-06', until: null };
const program = {
  schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 1,
  people: [
    { id: 'p1', person: { kind: 'user', id: 'parent-1' } },
    { id: 'c1', person: { kind: 'user', id: 'child-1' } },
  ],
  sections: [{ uid: 'main', title: 'Main', rows: ['a', 'r', 's', 'o', 'n'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open', image: '/media/a.png' }, rule: { kind: 'repeat' }, span },
    r: { title: 'Turn', item: {}, rule: { kind: 'rotate', over: 'people', value: 'turn:{person.id}' }, span },
    s: { title: 'Song', item: {}, rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] }, span, cells: { '2030-01-13': { input: 'song:9', once: true } } },
    o: { title: 'Off', item: { input: 'video:1' }, rule: { kind: 'repeat' }, span, off: ['2030-01-06'] },
    n: { title: 'Note', item: {}, rule: { kind: 'repeat' }, span },
  },
  occurrences: {},
};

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
let heldReads;
let occurrences;
const clock = () => now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'series-a');
const listOf = (date) => yaml.load(readFileSync(path.join(seriesDir(), 'plans', writtenListFile(date)), 'utf8'));
const inputs = (plan) => Object.fromEntries(plan.list.sections.flatMap((section) => section.items.map((item) => [item.uid, item.active === false ? null : item.input ?? null])));

let closing;
let launches;

/** A meeting night: what launched marks its date (MarkOccurrenceLaunched), as a tap on the TV does. */
async function launched(date) {
  const occurrenceId = OccurrenceId.of('series-a', date);
  const occurrence = await occurrences.get({ householdId: 'home', occurrenceId });
  occurrence.markLaunched(new Date(`${date}T20:00:00Z`));
  await occurrences.save({ householdId: 'home', occurrence, expectedVersion: occurrence.version });
}

/** The job's pass on a day: the legacy keep (hold, then write), then the closing job (the dual write). */
async function pass(day) {
  now = new Date(`${day}T12:00:00Z`);
  await service.keepCurrent(ids);
  await closing.execute(ids);
}

/**
 * Four meetings: the 6th is held before closing ran (backfilled from the held
 * history), the 13th (a `once` song) and the 20th closed by the closing job.
 * Every night something launched unless `lapse` names it.
 */
async function meetings({ lapse = null } = {}) {
  await service.keepCurrent(ids);
  now = new Date('2030-01-07T12:00:00Z');
  await service.keepCurrent(ids);
  await new YamlAgendaHousekeeping({ pathForHousehold: () => dir, steps: [backfill], clock, logger, occurrences }).runPending({ householdId: 'home' });
  for (const [date, day] of [['2030-01-13', '2030-01-14'], ['2030-01-20', '2030-01-21']]) {
    if (date !== lapse) await launched(date);
    await pass(day);
  }
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-held-switch-'));
  logs.length = 0;
  now = new Date('2030-01-03T12:00:00Z');
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  heldReads = 'legacy';
  const seriesModel = new YamlSeriesRepository({ pathForHousehold: () => dir });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold: () => dir });
  const materializer = () => 'series';
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer, logger });
  const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences, logger });
  const heldState = new HeldStateReader({ store, repository: occurrences, heldReads: () => heldReads, logger });
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger, seriesColumns, heldState });
  service = new AgendaProgramService({
    store, writer, clock, logger, materializer, heldState,
    heldComparison: new CompareHeldValues({ occurrences, logger, clock }),
    syncSeries: (input) => sync.execute(input),
  });
  launches = launchActivity();
  closing = new CloseDueOccurrences({
    schedule: new WrittenListSchedule({ store }), occurrences, launchActivity: launches,
    contents: new WrittenListContents({ store }), presentation: new WrittenListPresentation(),
    directory: knownPeople(['user:parent-1', 'user:child-1']), clock, logger, serialization: new SeriesSerialization(),
  });
  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document: program });
  await service.syncFromProgram(ids);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/**
 * A held cell as the closed date file freezes it: what it showed (title, label,
 * image) and the value it played, with the row's action. Playback options are
 * not frozen, and an off row keeps no value.
 */
function frozen(row) {
  const item = {};
  for (const key of ['title', 'label', 'image']) if (row.item[key]) item[key] = row.item[key];
  if (row.state === 'on' && row.item.input) item.input = row.item.input;
  return { ...row, item };
}
const asFrozen = (table) => table.columns.map((column) => (column.held ? { ...column, rows: column.rows.map(frozen) } : column));

describe('the held read switch', () => {
  it('with the held history backfilled into closed files, the planner reads the same table under either flag', async () => {
    await meetings();
    const legacy = await service.table({ ...ids, from: '2030-01-06', count: 6 });
    heldReads = 'closed';
    const closed = await service.table({ ...ids, from: '2030-01-06', count: 6 });
    // Every open date, and the held dates' values, states and display, are the same.
    expect(closed.columns.map((column) => [column.date, column.held, column.skipped])).toEqual(legacy.columns.map((column) => [column.date, column.held, column.skipped]));
    expect(asFrozen(closed)).toEqual(asFrozen(legacy));
    expect(closed.columns.filter((column) => !column.held)).toEqual(legacy.columns.filter((column) => !column.held));
    // The only differences are what a held cell never froze: playback options, and an off row's value.
    const legacyHeld = legacy.columns.find((column) => column.date === '2030-01-06').rows;
    const closedHeld = closed.columns.find((column) => column.date === '2030-01-06').rows;
    expect(legacyHeld.find((row) => row.rowId === 'a').item).toEqual({ title: 'Item A', image: '/media/a.png', input: 'app:item-a', action: 'Open' });
    // The action is not frozen: the row's own is shown.
    expect(closedHeld.find((row) => row.rowId === 'a').item).toEqual({ title: 'Item A', image: '/media/a.png', input: 'app:item-a', action: 'Open' });
    expect(closedHeld.find((row) => row.rowId === 'o')).toMatchObject({ state: 'off', item: { title: 'Off' } });
    // An item that is on with nothing to play reads as on with no value, as the legacy history reads it.
    expect(legacyHeld.find((row) => row.rowId === 'n')).toMatchObject({ state: 'on', item: { title: 'Note' } });
    expect(closedHeld.find((row) => row.rowId === 'n')).toEqual(legacyHeld.find((row) => row.rowId === 'n'));
    expect(await service.heldValues(ids)).toEqual(await (heldReads = 'legacy', service.heldValues(ids)));
    expect(events('agenda.held.diff')).toEqual([]);
    expect(events('agenda.held.same').length).toBeGreaterThan(0);
  });

  it('the list writer writes the same open lists under either flag', async () => {
    await meetings();
    await service.rewriteLists(ids);
    const legacy = [listOf('2030-01-27'), listOf('2030-02-03')].map(inputs);
    heldReads = 'closed';
    await service.rewriteLists(ids);
    expect([listOf('2030-01-27'), listOf('2030-02-03')].map(inputs)).toEqual(legacy);
  });

  it('a date that lapsed in the date files holds nothing and moves no cursor, although the legacy history holds it', async () => {
    // Nothing launched on the 20th: the closing job lapses it; the legacy job holds it all the same.
    await meetings({ lapse: '2030-01-20' });
    expect(Object.keys(yaml.load(readFileSync(path.join(seriesDir(), 'history.yml'), 'utf8')).held)).toContain('2030-01-20');
    expect((await occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-20') })).status).toBe('lapsed');

    const legacy = await service.table({ ...ids, from: '2030-01-06', count: 4 });
    heldReads = 'closed';
    const closed = await service.table({ ...ids, from: '2030-01-06', count: 4 });
    const column = (table, date) => table.columns.find((entry) => entry.date === date);
    expect(column(legacy, '2030-01-20').rows.length).toBeGreaterThan(0);
    expect(column(closed, '2030-01-20')).toMatchObject({ held: true, rows: [] });
    // The song rotation continues from the 13th (a `once` song left its cursor on the 6th's), not from the 20th.
    const song = (table) => column(table, '2030-01-27').rows.find((row) => row.rowId === 's').item.input;
    const songOn20 = column(legacy, '2030-01-20').rows.find((row) => row.rowId === 's').item.input;
    expect(song(legacy)).not.toBe(songOn20);
    expect(song(closed)).toBe(songOn20);
    expect(events('agenda.held.diff').at(-1).data.heldOnlyInLegacy).toEqual(['2030-01-20']);
  });
});
