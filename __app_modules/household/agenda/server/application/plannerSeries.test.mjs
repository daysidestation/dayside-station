/**
 * The planner on the series (Phase 10): the series files are the source. The
 * program is read as the series says it (SeriesProgramView) and never
 * written, and a change made to the series (an item, a section, a date's
 * skip or pick) reaches both the planner table and the lists computed on read.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SeriesProgramView } from './SeriesProgramView.mjs';
import { programToSeries } from '../domain/services/programToSeries.mjs';
import { createSeriesCommands, createSeriesRuntime, fakeDirectory, writeOccurrenceFile, writeSeriesFile } from '../testing/seriesRuntime.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const series = {
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-06', until: null };
// The planner's rows as they were; seeded as the series files they translate to (each row id kept as its item's alias).
const program = {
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
};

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
let runtime;
let service;
let commands;
let opCount;
const clock = () => now;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-planner-series-'));
  logs.length = 0;
  opCount = 0;
  now = new Date('2030-01-03T12:00:00Z');
  const written = programToSeries({ series, program });
  writeSeriesFile(dir, { schema: 'agenda-series/v3', version: 1, ...written.series });
  for (const plain of written.occurrences.values()) writeOccurrenceFile(dir, { schema: 'agenda-occurrence/v1', version: 1, ...plain });
  runtime = createSeriesRuntime({ dir, clock, logger, directory: fakeDirectory(['user:parent-1', 'user:child-1', 'guest:guest-1']) });
  service = runtime.service;
  commands = createSeriesCommands({ dir, runtime, clock, logger, people: ['user:parent-1', 'user:child-1', 'guest:guest-1'] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A series command batch, as the planner sends it. */
const apply = (...batch) => {
  opCount += 1;
  return commands.apply.execute({ ...ids, opId: `op-${opCount}`, commands: batch });
};
const titles = (plan) => plan.list.sections.flatMap((section) => section.items.map((item) => item.title));

describe('the planner on the series', () => {
  it('reads the program as the series says it, with no revision, and reports nothing it cannot hold', async () => {
    const table = await service.table({ ...ids, from: '2030-01-06', count: 5 });
    expect(table.planner).toBe('series');
    expect(table.program.revision).toBeUndefined();
    expect(table.program.sections[0].rows).toEqual(['a', 'r', 'p']);
    expect(table.columns.find((column) => column.date === '2030-01-27').skipped).toBe(true);
    expect(table.columns[0].rows.find((row) => row.rowId === 'p').item.input).toBe('song:4');
    expect(table.itemIds).toEqual({});
    expect(events('agenda.planner.not_projected')).toEqual([]);
    expect(events('agenda.occurrence.series_read_failed')).toEqual([]);
  });

  it('a series item retitled, added or moved reaches the table and the list', async () => {
    await apply(
      { aggregate: 'series', type: 'changeItem', itemId: 'item-a', change: { title: 'First thing' } },
      { aggregate: 'series', type: 'addItem', item: { title: 'Story', target: 'book:1', action: 'Play', availability: { span: { from: '2030-01-06' } } }, placement: { section: 'main', after: 'start' } },
    );
    const [tonight] = (await service.table({ ...ids, from: '2030-01-06', count: 2 })).columns;
    expect(tonight.rows.map((row) => row.rowId)).toEqual(['story', 'a', 'r', 'p']);
    const list = await runtime.lists.read({ ...ids, date: '2030-01-06' });
    expect(titles(list.document)).toEqual(['Story', 'First thing', 'Turn', 'Pick']);
  });

  it('a date skipped and a pick made in the date files show in the table and the lists', async () => {
    await apply(
      { aggregate: 'series-a/2030-01-13', type: 'skip' },
      { aggregate: 'series-a/2030-01-20', type: 'changeItem', itemId: 'pick', change: { selection: { value: 'song:9', mode: 'carry' } } },
    );
    const columns = (await service.table({ ...ids, from: '2030-01-06', count: 4 })).columns;
    expect(columns.find((column) => column.date === '2030-01-13').skipped).toBe(true);
    expect(columns.find((column) => column.date === '2030-01-20').rows.find((row) => row.rowId === 'p').item.input).toBe('song:9');
    expect(await runtime.lists.read({ ...ids, date: '2030-01-13' })).toBeNull();
    const list = await runtime.lists.read({ ...ids, date: '2030-01-20' });
    const pick = list.document.list.sections.flatMap((section) => section.items).find((item) => item.uid === 'p');
    expect(pick.input ?? pick.play?.contentId).toBe('song:9');
  });

  it('an item left with no dates still reads (a row with `on: []`); a row the contract refuses is left out, logged', async () => {
    await apply({ aggregate: 'series', type: 'changeItem', itemId: 'item-a', change: { availability: { on: [] } } });
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(table.program.rows.a.on).toEqual([]);
    const view = new SeriesProgramView({ series: runtime.seriesModel, occurrences: runtime.occurrences, logger });
    // Refuses the projected row a (no dates) and nothing else: the read is never refused, it leaves that row out.
    view.check = (document) => (document.rows?.a?.on?.length === 0
      ? { valid: false, errors: [{ field: 'rows.a.on', message: 'broken' }] }
      : { valid: true, errors: [] });
    const read = await view.readProgram(ids);
    expect(read.document.rows.a).toBeUndefined();
    expect(read.document.sections[0].rows).toEqual(['r', 'p']);
    expect(events('agenda.planner.projection_invalid')).toHaveLength(1);
    expect(events('agenda.planner.projection_invalid')[0].data).toMatchObject({ repaired: [{ rowId: 'a', as: 'left_out' }] });
  });
});
