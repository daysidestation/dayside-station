/**
 * The side-by-side week (Phase 8): every planner read and every screen menu
 * resolves the open dates a second time through the series model and logs
 * `agenda.occurrence.diff` at most once per series, date and surface for each
 * distinct difference. The reads still write nothing, and a failing check
 * never costs the read.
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
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger });
  service = new AgendaProgramService({ store, writer, clock, logger, occurrenceComparison: new CompareOccurrences({ logger }) });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the side-by-side check on planner reads', () => {
  it('agrees on every open date, logs each once, and writes nothing', async () => {
    await setUp();
    const before = treeFingerprint(dir);
    for (let poll = 0; poll < 4; poll += 1) await service.table({ ...ids, from: '2030-01-06', count: 5 });
    expect(treeFingerprint(dir)).toEqual(before);
    expect(events('agenda.occurrence.diff')).toEqual([]);
    expect(events('agenda.occurrence.same').map((entry) => entry.data.date)).toEqual(['2030-01-06', '2030-01-13', '2030-01-20', '2030-01-27', '2030-02-03']);
  });

  it('a check that cannot run is logged once and the table still reads', async () => {
    const broken = program();
    // A section id the legacy program accepts and the series model does not.
    broken.sections[0].uid = 'main section';
    await setUp(broken);
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(table.columns).toHaveLength(2);
    expect(events('agenda.occurrence.compare_failed')).toHaveLength(1);
  });
});

describe('the side-by-side check on the screen menu', () => {
  it('compares the written list a screen is served, once per list revision', async () => {
    await setUp();
    await service.keepCurrent(ids);
    const plan = yaml.load(readFileSync(listFile('2030-01-06'), 'utf8'));
    await service.compareMenu(ids, { date: '2030-01-06', revision: plan.revision });
    await service.compareMenu(ids, { date: '2030-01-06', revision: plan.revision });
    const menu = events('agenda.occurrence.same').filter((entry) => entry.data.surface === 'menu');
    expect(menu.map((entry) => entry.data.date)).toEqual(['2030-01-06']);
    expect(events('agenda.occurrence.diff')).toEqual([]);
  });

  it('a written list that went stale shows as a menu difference', async () => {
    await setUp();
    await service.keepCurrent(ids);
    const plan = yaml.load(readFileSync(listFile('2030-01-06'), 'utf8'));
    plan.list.sections[0].items[0].input = 'app:other';
    // A stale list as stored (as if written before a program edit); the store's read is the menu's source.
    writeFileSync(listFile('2030-01-06'), yaml.dump(plan));
    await service.compareMenu(ids, { date: '2030-01-06', revision: plan.revision });
    const diffs = events('agenda.occurrence.diff');
    expect(diffs).toHaveLength(1);
    expect(diffs[0].data).toMatchObject({ surface: 'menu', date: '2030-01-06', changed: [{ itemId: 'item-a', field: 'target', legacy: 'app:other', series: 'app:item-a' }] });
  });
});
