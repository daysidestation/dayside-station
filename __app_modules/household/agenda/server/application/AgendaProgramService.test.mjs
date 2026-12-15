import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { AgendaProgramService } from './AgendaProgramService.mjs';
import { writtenPlanId, writtenListFile } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'midweek' };
const span = { from: '2025-12-31', until: null };
// Meets on Wednesdays: 2025-12-31, 2026-01-07, 01-14, 01-21.
const series = {
  schema: 'agenda-series/v2',
  household_id: 'home',
  series_id: 'midweek',
  revision: 0,
  title: 'Midweek',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' },
};
const program = () => ({
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'midweek',
  revision: 4,
  people: [{ id: 'p1', person: { kind: 'user', id: 'person-1' } }],
  sections: [{ uid: 'main', rows: ['a', 'b', 'r'] }],
  rows: {
    a: { title: 'Game', item: { input: 'app:game', action: 'Open' }, rule: { kind: 'repeat' }, span },
    b: {
      title: 'Song',
      item: {},
      rule: { kind: 'pick', when_empty: 'hold' },
      span,
      cells: { '2026-01-07': { input: 'src:song/1' } },
    },
    r: { title: 'Turn', item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, span },
  },
  occurrences: {},
});

const directory = { resolve: async () => ({ display: { name: 'One', avatar: null } }) };
const sequenceSource = { sequence: async () => ({ ids: [], title: 'None' }) };
const logs = [];
const logger = {
  info: (event, data) => logs.push({ level: 'info', event, data }),
  warn: (event, data) => logs.push({ level: 'warn', event, data }),
  error: (event, data) => logs.push({ level: 'error', event, data }),
};

let dir;
let store;
let service;
let now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'midweek');
const events = (name) => logs.filter((entry) => entry.event === name);
const setCell = (opId, row, date, input, extra = {}) => ({
  op_id: opId,
  type: 'set-cell',
  row,
  date,
  value: { input },
  ...extra,
});
const apply = (commands) => service.applyCommands({ ...ids, commands, actor: 'person-1', device: 'laptop' });
const stored = async () => (await store.readProgram(ids)).document;
const journalLines = () => {
  const journal = path.join(seriesDir(), 'journal');
  return readdirSync(journal).flatMap((name) => readFileSync(path.join(journal, name), 'utf8').trim().split('\n'));
};

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  logs.length = 0;
  now = new Date('2026-01-05T20:00:00Z');
  const clock = () => now;
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger });
  service = new AgendaProgramService({ store, writer, clock, logger });
  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document: program() });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('applyCommands', () => {
  it('applies a command once per op id', async () => {
    const first = await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    expect(first).toMatchObject({ revision: 5, applied: ['op-1'], rejected: [], overwrote: [] });
    const second = await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    expect(second).toMatchObject({ revision: 5, applied: ['op-1'], rejected: [] });
    expect((await stored()).revision).toBe(5);
    expect(journalLines()).toHaveLength(1);
  });

  it('rejects a held date and applies the rest of the batch', async () => {
    const result = await apply([
      setCell('op-1', 'b', '2025-12-31', 'src:song/9'),
      setCell('op-2', 'b', '2026-01-14', 'src:song/2'),
      { op_id: 'op-3', type: 'set-cell', row: 'ghost', date: '2026-01-14', value: { input: 'x' } },
    ]);
    expect(result.applied).toEqual(['op-2']);
    expect(result.rejected).toEqual([
      { op_id: 'op-1', code: 'held_occurrence', message: 'That meeting has already happened' },
      { op_id: 'op-3', code: 'unknown_row', message: 'No such row' },
    ]);
    expect(events('agenda.program.rejected')).toHaveLength(2);
    expect((await stored()).rows.b.cells['2026-01-14']).toEqual({ input: 'src:song/2' });
  });

  it('refuses a restore sent from outside and a command with no op id', async () => {
    const result = await apply([
      { op_id: 'op-1', type: 'restore', path: ['rows', 'a'], value: undefined },
      { type: 'set-note', date: '2026-01-14', note: 'x' },
    ]);
    expect(result.applied).toEqual([]);
    expect(result.rejected.map((entry) => entry.code)).toEqual(['invalid_command', 'invalid_command']);
    expect((await stored()).revision).toBe(4);
  });

  it('refuses a command that would leave the program invalid', async () => {
    const result = await apply([{ op_id: 'op-1', type: 'update-row', row: 'a', changes: { rule: { kind: 'magic' } } }]);
    expect(result.rejected).toEqual([{ op_id: 'op-1', code: 'invalid_document', message: expect.any(String) }]);
  });

  it('reports a value replaced from another device', async () => {
    const result = await apply([
      setCell('op-1', 'b', '2026-01-07', 'src:song/3', { prev: { input: 'src:song/2' } }),
      setCell('op-2', 'b', '2026-01-14', 'src:song/4', { prev: { input: null } }),
    ]);
    expect(result.overwrote).toEqual([{ op_id: 'op-1', value: 'src:song/1' }]);
    expect(events('agenda.editor.overwrote')).toHaveLength(1);
    const logged = events('agenda.editor.overwrote')[0].data;
    expect(JSON.stringify(logged)).not.toContain('src:song');
    expect(logged.replacedDigest).toMatch(/^sha256:[0-9a-f]+$/);
    expect(result.applied).toEqual(['op-1', 'op-2']);
  });

  it('writes one journal line per command, and logs each', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2'), setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    const lines = journalLines().map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      op_id: 'op-1',
      actor: 'person-1',
      device: 'laptop',
      type: 'set-cell',
      target: { row: 'b', date: '2026-01-14' },
      revision: 5,
      after: { path: ['rows', 'b', 'cells', '2026-01-14'], value: { input: 'src:song/2' } },
    });
    expect(lines[0].at).toBe('2026-01-05T20:00:00.000Z');
    expect(events('agenda.program.command')).toHaveLength(2);
  });

  it('writes the current and next lists after a change', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    const next = await store.readOccurrence({ ...ids, date: '2026-01-14' });
    expect(next.document.list.sections[0].items.find((item) => item.uid === 'b').input).toBe('src:song/2');
  });

  it('refuses a series that has not been moved to the program model', async () => {
    writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump({ ...series, schema: 'agenda-series/v1' }));
    const attempt = apply([setCell('op-1', 'b', '2026-01-14', 'x')]);
    await expect(attempt).rejects.toMatchObject({ code: 'series_not_migrated' });
  });

  it('continues from a program edited by hand, and says so', async () => {
    const file = path.join(seriesDir(), 'program.yml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('title: Game', 'title: Games'));
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    expect(events('agenda.plan.external_write')).toHaveLength(1);
    expect((await stored()).rows.a.title).toBe('Games');
  });
});

describe('undo', () => {
  it('restores the value before a command', async () => {
    await apply([setCell('op-1', 'b', '2026-01-07', 'src:song/3')]);
    const by = { actor: 'person-1', device: 'laptop' };
    const result = await service.undo({ ...ids, opId: 'op-1', undoOpId: 'undo-op-1', ...by });
    expect(result.applied).toEqual(['undo-op-1']);
    expect((await stored()).rows.b.cells['2026-01-07']).toEqual({ input: 'src:song/1' });
    expect((await stored()).revision).toBe(6);
    const again = await service.undo({ ...ids, opId: 'op-1', undoOpId: 'undo-op-1' });
    expect(again.revision).toBe(6);
  });
  it('undo, redo, undo again: each step is its own op', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    const cell = async () => (await stored()).rows.b.cells?.['2026-01-14'];
    await service.undo({ ...ids, opId: 'op-1', undoOpId: 'u-1' });
    expect(await cell()).toBeUndefined();
    await service.undo({ ...ids, opId: 'u-1', undoOpId: 'r-1' });
    expect(await cell()).toEqual({ input: 'src:song/2' });
    const again = await service.undo({ ...ids, opId: 'op-1', undoOpId: 'u-2' });
    expect(again.applied).toEqual(['u-2']);
    expect(await cell()).toBeUndefined();
  });
  it('needs an op id of its own', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    await expect(service.undo({ ...ids, opId: 'op-1' })).rejects.toMatchObject({ code: 'invalid_request' });
  });
  it('refuses an unknown op id', async () => {
    await expect(service.undo({ ...ids, opId: 'nope', undoOpId: 'u-1' })).rejects.toMatchObject({ code: 'not_found' });
  });
  it('restores a cell changed since, and reports what it replaced', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    await apply([setCell('op-2', 'b', '2026-01-14', 'src:song/3')]);
    const result = await service.undo({ ...ids, opId: 'op-1', undoOpId: 'undo-op-1' });
    expect(result.applied).toEqual(['undo-op-1']);
    expect(result.overwrote).toHaveLength(1);
    expect((await stored()).rows.b.cells?.['2026-01-14']).toBeUndefined();
    const logged = events('agenda.editor.overwrote').at(-1).data;
    expect(logged).toMatchObject({ opId: 'undo-op-1', undoes: 'op-1' });
    expect(JSON.stringify(logged)).not.toContain('src:song');
    expect(logged.beforeDigest).toMatch(/^sha256:[0-9a-f]+$/);
    expect(logged.afterDigest).toMatch(/^sha256:[0-9a-f]+$/);
  });
  it('refuses to undo a row change that later edits built on, naming the row', async () => {
    const addRow = { op_id: 'op-1', type: 'add-row', rowId: 'n', row: { title: 'New', item: {} }, section: 'main',
      date: '2026-01-14' };
    await apply([addRow]);
    await apply([setCell('op-2', 'n', '2026-01-14', 'src:song/9')]);
    const undone = service.undo({ ...ids, opId: 'op-1', undoOpId: 'undo-op-1' });
    await expect(undone).rejects.toMatchObject({ code: 'undo_conflict', row: 'n' });
    expect((await stored()).rows.n).toBeDefined();
  });
  it('undoes an added row while keeping a later move of another row', async () => {
    const addRow = { op_id: 'op-1', type: 'add-row', rowId: 'n', row: { title: 'New', item: {} }, section: 'main',
      date: '2026-01-14' };
    await apply([addRow]);
    await apply([{ op_id: 'op-2', type: 'move-row', row: 'a', section: 'main' }]);
    await service.undo({ ...ids, opId: 'op-1', undoOpId: 'undo-op-1' });
    expect((await stored()).sections[0].rows).toEqual(['b', 'r', 'a']);
    expect((await stored()).rows.n).toBeUndefined();
  });
});

describe('freezing', () => {
  it('freezes an elapsed list once and never rewrites it', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-01-08T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    const frozenFile = path.join(seriesDir(), 'plans', writtenListFile('2026-01-07'));
    const frozen = yaml.load(readFileSync(frozenFile, 'utf8'));
    expect(frozen.status).toBe('held');
    const history = await store.readHistory(ids);
    expect(history.held['2026-01-07']).toEqual({ plan_id: writtenPlanId('2026-01-07'), rows: { a: 'a', b: 'b', r: 'r' } });
    expect(events('agenda.occurrence.held')).toHaveLength(1);
    const bytes = readFileSync(frozenFile, 'utf8');
    await apply([setCell('op-3', 'a', '2026-01-21', 'app:other')]);
    expect(readFileSync(frozenFile, 'utf8')).toBe(bytes);
    expect(events('agenda.occurrence.held')).toHaveLength(1);
    const rejected = await apply([setCell('op-4', 'b', '2026-01-07', 'src:song/8')]);
    expect(rejected.rejected).toEqual([
      { op_id: 'op-4', code: 'held_occurrence', message: 'That meeting has already happened' },
    ]);
  });
});

describe('table', () => {
  beforeEach(() => {
    const heldPlan = {
      schema: 'agenda-plan/v1',
      plan_id: 'old-1',
      list: {
        sections: [{
          uid: 's',
          items: [
            { uid: 'old-a', title: 'Game', input: 'app:game', action: 'Open', active: true },
            { uid: 'old-b', title: 'Song', input: 'src:song/0', active: false },
            { uid: 'old-r', title: 'Turn', input: 'x:2', active: true },
          ],
        }],
      },
    };
    writeFileSync(path.join(seriesDir(), 'plans', 'old-1.yml'), yaml.dump(heldPlan));
    const history = {
      held: { '2025-12-31': { plan_id: 'old-1', rows: { a: 'old-a', b: 'old-b', r: 'old-r' } } },
      aliases: {},
    };
    writeFileSync(path.join(seriesDir(), 'history.yml'), yaml.dump(history));
  });

  it('shows held dates from their files and open dates from the program', async () => {
    const table = await service.table({ ...ids, from: '2025-12-24', count: 4 });
    expect(table.revision).toBe(4);
    expect(table.current).toMatchObject({ date: '2026-01-07' });
    expect(table.columns.map((column) => [column.date, column.held])).toEqual([
      ['2025-12-24', true],
      ['2025-12-31', true],
      ['2026-01-07', false],
      ['2026-01-14', false],
    ]);
    expect(table.columns[0].rows).toEqual([]);
    const held = table.columns[1];
    expect(held.rows.map((row) => [row.rowId, row.state, row.source, row.item.input])).toEqual([
      ['a', 'on', 'held', 'app:game'],
      ['b', 'off', 'held', 'src:song/0'],
      ['r', 'on', 'held', 'x:2'],
    ]);
    expect(held.rows[0].item.uid).toBeUndefined();
    const open = table.columns[2];
    expect(open.rows.find((row) => row.rowId === 'r').item.input).toBe('x:3');
    expect(table.program.rows.a.title).toBe('Game');
  });

  it('defaults to two held dates, the current one and six after', async () => {
    const table = await service.table(ids);
    expect(table.columns).toHaveLength(9);
    expect(table.columns[2].date).toBe('2026-01-07');
  });

  it('flags an upcoming cell whose source answered that its content is gone', async () => {
    const asked = [];
    const playability = {
      canPlay: async (input) => {
        asked.push(input);
        return { state: input === 'src:song/1' ? 'missing' : 'playable', sourceId: 'src' };
      },
    };
    const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock: () => now, logger });
    service = new AgendaProgramService({ store, writer, clock: () => now, logger, playability });
    const table = await service.table({ ...ids, from: '2025-12-31', count: 3 });
    const cellOf = (date, rowId) => table.columns.find((column) => column.date === date)
      .rows.find((row) => row.rowId === rowId);
    expect(cellOf('2026-01-07', 'b').flags).toContain('cannot_play');
    expect(cellOf('2026-01-07', 'a').flags).not.toContain('cannot_play');
    // Held dates are not checked; a second read uses the cached answers.
    expect(asked).not.toContain('src:song/0');
    const count = asked.length;
    await service.table({ ...ids, from: '2025-12-31', count: 3 });
    expect(asked.length).toBe(count);
  });

  it('a source that never answers neither holds a save nor the read, and is not flagged', async () => {
    const playability = { canPlay: () => new Promise(() => {}) };
    const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock: () => now, logger });
    const after = (ms, task) => { const timer = setTimeout(task, ms); return () => clearTimeout(timer); };
    service = new AgendaProgramService({ store, writer, clock: () => now, logger, playability, after });
    const started = Date.now();
    const reading = service.table({ ...ids, from: '2025-12-31', count: 3 });
    // A save made while the read waits on the source goes through at once.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const saveStarted = Date.now();
    await apply([setCell('op-hung', 'b', '2026-01-14', 'src:song/2')]);
    expect(Date.now() - saveStarted).toBeLessThan(500);
    const table = await reading;
    expect(Date.now() - started).toBeLessThan(2000);
    const flagged = table.columns.flatMap((column) => column.rows).filter((row) => row.flags?.includes('cannot_play'));
    expect(flagged).toEqual([]);
  });

  it('reports the last held value of each row', async () => {
    expect(await service.heldValues(ids)).toEqual({ a: 'app:game', r: 'x:2' });
  });

  it('a planner read hands its held values to the closed-occurrence comparison (dual write)', async () => {
    const compared = [];
    const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock: () => now, logger });
    const heldComparison = { execute: async (input) => { compared.push(input); return { same: true }; } };
    service = new AgendaProgramService({ store, writer, clock: () => now, logger, heldComparison });
    await service.table({ ...ids, from: '2025-12-24', count: 4 });
    expect(await service.heldValues(ids)).toEqual({ a: 'app:game', r: 'x:2' });
    // The dates the old history holds go too, so a date held in one and not the other shows (not only values).
    expect(compared).toEqual([
      { ...ids, legacy: { a: 'app:game', r: 'x:2' }, legacyHeldDates: ['2025-12-31'] },
      { ...ids, legacy: { a: 'app:game', r: 'x:2' }, legacyHeldDates: ['2025-12-31'] },
    ]);
  });

  it('a failing comparison never fails the planner read', async () => {
    const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock: () => now, logger });
    const heldComparison = { execute: async () => { throw Object.assign(new Error('unreadable'), { code: 'invalid_document', field: 'series-a/20300106.yml' }); } };
    service = new AgendaProgramService({ store, writer, clock: () => now, logger, heldComparison });
    const table = await service.table({ ...ids, from: '2025-12-24', count: 4 });
    expect(table.columns.length).toBe(4);
    expect(events('agenda.held.compare_failed')[0].data).toMatchObject({ seriesId: 'midweek', code: 'invalid_document', field: 'series-a/20300106.yml' });
  });
});

describe('skipping the current meeting', () => {
  const turnOn = async (date) => {
    const list = await store.readOccurrence({ ...ids, date });
    return list?.document.list.sections[0].items.find((item) => item.uid === 'r')?.input;
  };
  const skip = (opId, skipped) => apply([{ op_id: opId, type: 'skip-occurrence', date: '2026-01-07', skipped }]);

  it('does not count the skipped meeting as played', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    expect(await turnOn('2026-01-07')).toBe('x:1');
    await skip('op-2', true);
    await apply([setCell('op-3', 'b', '2026-01-21', 'src:song/3')]);
    const history = await store.readHistory(ids);
    expect(history.held['2026-01-07']).toBeUndefined();
    expect(await turnOn('2026-01-14')).toBe('x:1');
    const table = await service.table({ ...ids, from: '2026-01-07', count: 2 });
    expect(table.columns[0]).toMatchObject({ date: '2026-01-07', skipped: true, rows: [] });
    expect(table.columns[1].rows.find((row) => row.rowId === 'r').item.input).toBe('x:1');
  });

  it('un-skipping before the date passes is the same as never skipping', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    const never = await service.table({ ...ids, from: '2026-01-07', count: 3 });
    await skip('op-2', true);
    await skip('op-3', false);
    const restored = await service.table({ ...ids, from: '2026-01-07', count: 3 });
    expect(restored.columns).toEqual(never.columns);
    expect(await turnOn('2026-01-07')).toBe('x:1');
    expect(await turnOn('2026-01-14')).toBe('x:2');
    expect((await store.readHistory(ids)).held).toEqual({});
  });

  it('skipping a later meeting leaves the current one and moves its turn to the next', async () => {
    await apply([{ op_id: 'op-1', type: 'skip-occurrence', date: '2026-01-14', skipped: true }]);
    const table = await service.table({ ...ids, from: '2026-01-07', count: 3 });
    expect(table.columns[1]).toMatchObject({ date: '2026-01-14', skipped: true, rows: [] });
    const turns = [table.columns[0], table.columns[2]].map((column) => {
      return column.rows.find((row) => row.rowId === 'r').item.input;
    });
    expect(turns).toEqual(['x:1', 'x:2']);
    expect(await turnOn('2026-01-07')).toBe('x:1');
  });

  it('cannot be un-skipped once its date has passed', async () => {
    await skip('op-1', true);
    now = new Date('2026-01-08T20:00:00Z');
    const result = await skip('op-2', false);
    expect(result.applied).toEqual([]);
    expect(result.rejected).toEqual([
      { op_id: 'op-2', code: 'held_occurrence', message: 'That meeting has already happened' },
    ]);
  });

  it('moves the list of a skipped meeting aside once its date has passed', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    await skip('op-2', true);
    now = new Date('2026-01-08T20:00:00Z');
    await apply([setCell('op-3', 'b', '2026-01-21', 'src:song/3')]);
    expect(await store.readOccurrence({ ...ids, date: '2026-01-07' })).toBeNull();
    expect((await store.readHistory(ids)).held['2026-01-07']).toBeUndefined();
    expect(await turnOn('2026-01-14')).toBe('x:1');
  });
});

describe('a list file broken by hand', () => {
  const breakList = (date) => {
    writeFileSync(path.join(seriesDir(), 'plans', writtenListFile(date)), 'schema: agenda-plan/v2\nlist: [');
  };

  it('is rewritten from the program and never blocks a command or the table', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    breakList('2026-01-14');
    const result = await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    expect(result.applied).toEqual(['op-2']);
    const rewritten = await store.readOccurrence({ ...ids, date: '2026-01-14' });
    expect(rewritten.document.list.sections[0].items.find((item) => item.uid === 'b').input).toBe('src:song/2');
    expect(events('agenda.plan.external_write').map((entry) => entry.data.date)).toContain('2026-01-14');
    breakList('2026-01-14');
    expect((await service.table(ids)).columns).toHaveLength(9);
  });

  it('a broken held file shows an empty held column instead of failing', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-01-08T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    breakList('2026-01-07');
    const table = await service.table({ ...ids, from: '2026-01-07', count: 2 });
    expect(table.columns[0]).toMatchObject({ date: '2026-01-07', held: true, rows: [] });
  });

  it('is moved aside once its meeting has passed, and reported once', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    breakList('2026-01-07');
    now = new Date('2026-01-08T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    await apply([setCell('op-3', 'b', '2026-01-28', 'src:song/4')]);
    await service.table(ids);
    expect(existsSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-07')))).toBe(false);
    expect(existsSync(path.join(seriesDir(), 'plans', '_broken', writtenListFile('2026-01-07')))).toBe(true);
    const reports = events('agenda.plan.external_write').filter((entry) => entry.data.date === '2026-01-07');
    expect(reports).toHaveLength(1);
  });

  it('is left alone when its meeting has passed, without stopping the series', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    breakList('2026-01-07');
    now = new Date('2026-01-08T20:00:00Z');
    const result = await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    expect(result.applied).toEqual(['op-2']);
    expect((await store.readHistory(ids)).held['2026-01-07']).toBeUndefined();
    expect(events('agenda.plan.external_write').some((entry) => entry.data.date === '2026-01-07')).toBe(true);
  });
});

describe('a crash part way through saving', () => {
  const failOnce = (method) => {
    const original = store[method].bind(store);
    store[method] = async (...args) => {
      store[method] = original;
      throw Object.assign(new Error('disk gone'), { code: 'EIO' });
    };
  };

  it('a failed program write applies nothing, and the retry applies once', async () => {
    failOnce('writeProgram');
    await expect(apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')])).rejects.toMatchObject({ code: 'EIO' });
    expect((await stored()).revision).toBe(4);
    const retry = await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    expect(retry).toMatchObject({ revision: 5, applied: ['op-1'] });
    expect(journalLines().filter((line) => line.includes('"op-1"'))).toHaveLength(1);
  });

  it('the program records its op ids, so a lost journal line never lets a retry apply twice', async () => {
    failOnce('appendJournal');
    const first = await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    expect(first).toMatchObject({ revision: 5, applied: ['op-1'] });
    expect((await stored()).applied_ops['op-1']).toEqual({ at: now.toISOString(), revision: 5 });
    expect(events('agenda.program.journal_failed')).toHaveLength(1);
    const retry = await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/9')]);
    expect(retry).toMatchObject({ revision: 5, applied: ['op-1'] });
    expect((await stored()).rows.b.cells['2026-01-14']).toEqual({ input: 'src:song/2' });
    expect(events('agenda.program.journal_gap')).toHaveLength(1);
    const gap = journalLines().map((line) => JSON.parse(line)).find((entry) => entry.type === 'journal-gap');
    expect(gap).toMatchObject({ op_ids: ['op-1'], revision: 5 });
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    expect(events('agenda.program.journal_gap')).toHaveLength(1);
  });

  it('refuses an op id older than 90 days instead of applying it again', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-04-10T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-04-15', 'src:song/3')]);
    const late = await apply([setCell('op-1', 'b', '2026-04-22', 'src:song/2')]);
    expect(late.applied).toEqual([]);
    expect(late.rejected).toEqual([{ op_id: 'op-1', code: 'stale_op', message: expect.stringMatching(/too old/) }]);
    expect((await stored()).rows.b.cells['2026-04-22']).toBeUndefined();
  });

  it('a crash while freezing, after history is saved, is finished by the next call', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-01-08T20:00:00Z');
    failOnce('writeOccurrence');
    await expect(apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')])).rejects.toMatchObject({ code: 'EIO' });
    expect((await store.readHistory(ids)).held['2026-01-07']).toBeDefined();
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    expect((await store.readOccurrence({ ...ids, date: '2026-01-07' })).document.status).toBe('held');
    expect(Object.keys((await store.readHistory(ids)).held)).toEqual(['2026-01-07']);
  });

  it('a held list missing from history is put back into history', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-01-08T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    await store.writeHistory({ ...ids, history: { held: {}, aliases: {} } });
    await apply([setCell('op-3', 'b', '2026-01-28', 'src:song/4')]);
    const held = (await store.readHistory(ids)).held['2026-01-07'];
    expect(held).toEqual({ plan_id: writtenPlanId('2026-01-07'), rows: { a: 'a', b: 'b', r: 'r' } });
    expect(events('agenda.occurrence.history_repaired')).toHaveLength(1);
  });

  it('a journal still down when the gap is recorded does not stop the next batch', async () => {
    failOnce('appendJournal');
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    const original = store.appendJournal.bind(store);
    store.appendJournal = async () => {
      throw Object.assign(new Error('disk gone'), { code: 'EIO' });
    };
    const second = await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    expect(second).toMatchObject({ revision: 6, applied: ['op-2'] });
    expect(events('agenda.program.journal_failed').length).toBeGreaterThanOrEqual(2);
    store.appendJournal = original;
    await apply([setCell('op-3', 'b', '2026-01-28', 'src:song/4')]);
    const gaps = journalLines().map((line) => JSON.parse(line)).filter((entry) => entry.type === 'journal-gap');
    expect(gaps.flatMap((entry) => entry.op_ids)).toEqual(['op-1', 'op-2']);
  });

  it('keeps op ids for 90 days only', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-04-10T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-04-15', 'src:song/3')]);
    expect(Object.keys((await stored()).applied_ops)).toEqual(['op-2']);
  });
});

describe('meetings that passed while nobody opened the planner', () => {
  it('are written and held in order, so each turn moves on once per meeting', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-02-02T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-02-11', 'src:song/3')]);
    const history = await store.readHistory(ids);
    expect(Object.keys(history.held)).toEqual(['2026-01-07', '2026-01-14', '2026-01-21', '2026-01-28']);
    const turnOn = async (date) => {
      const list = (await store.readOccurrence({ ...ids, date })).document;
      expect(list.status).toBe(date < '2026-02-04' ? 'held' : 'open');
      return list.list.sections[0].items.find((item) => item.uid === 'r').input;
    };
    const turns = [];
    for (const date of ['2026-01-07', '2026-01-14', '2026-01-21', '2026-01-28', '2026-02-04']) {
      turns.push(await turnOn(date));
    }
    expect(turns).toEqual(['x:1', 'x:2', 'x:3', 'x:1', 'x:2']);
    const table = await service.table({ ...ids, from: '2026-01-21', count: 2 });
    expect(table.columns.map((column) => column.rows.length)).toEqual([3, 3]);
    const backfilled = events('agenda.occurrence.backfilled').map((entry) => entry.data.date);
    expect(backfilled).toEqual(['2026-01-21', '2026-01-28']);
  });

  it('fill a meeting missing between two held ones, from what was held before it', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-01-22T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-02-04', 'src:song/3')]);
    rmSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-14')));
    const history = await store.readHistory(ids);
    delete history.held['2026-01-14'];
    await store.writeHistory({ ...ids, history });
    await apply([setCell('op-3', 'b', '2026-02-11', 'src:song/4')]);
    const held = Object.keys((await store.readHistory(ids)).held).sort();
    expect(held).toEqual(['2026-01-07', '2026-01-14', '2026-01-21']);
    const list = (await store.readOccurrence({ ...ids, date: '2026-01-14' })).document;
    expect(list.status).toBe('held');
    expect(list.list.sections[0].items.find((item) => item.uid === 'r').input).toBe('x:2');
  });

  it('reads what was held once for a run of missed meetings, not once per meeting', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    now = new Date('2026-01-15T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-01-21', 'src:song/3')]);
    const original = store.readPlanFile.bind(store);
    let reads = 0;
    store.readPlanFile = (...args) => {
      reads += 1;
      return original(...args);
    };
    now = new Date('2026-02-16T20:00:00Z');
    const document = await stored();
    const filled = await service.freezeElapsed({ ids, series, program: document, now, currentDate: '2026-02-18' });
    expect(filled).toEqual(['2026-01-21', '2026-01-28', '2026-02-04', '2026-02-11']);
    // 01-21 and 01-28 have lists; the four held meetings are read once, for 02-04, and carried to 02-11.
    expect(reads).toBe(4);
  });

  it('are not invented before the first meeting the planner wrote', async () => {
    now = new Date('2026-02-02T20:00:00Z');
    await apply([setCell('op-1', 'b', '2026-02-11', 'src:song/3')]);
    expect((await store.readHistory(ids)).held).toEqual({});
  });
});

describe('a content source that is down across a meeting', () => {
  let up;
  beforeEach(async () => {
    up = true;
    const source = {
      sequence: async () => {
        if (!up) {
          throw Object.assign(new Error('down'), { code: 'unavailable' });
        }
        return { ids: ['s:1', 's:2', 's:3', 's:4', 's:5', 's:6'], title: 'Box' };
      },
    };
    const clock = () => now;
    const writer = new OccurrenceWriter({ store, directory, sequenceSource: source, clock, logger });
    service = new AgendaProgramService({ store, writer, clock, logger });
    const withNext = program();
    withNext.sections[0].rows.push('n');
    withNext.rows.n = { title: 'Next', item: {}, rule: { kind: 'next', within: 'src:box' }, span };
    await store.writeProgram({ ...ids, document: withNext });
  });
  const played = async (date, uid) => {
    const list = (await store.readOccurrence({ ...ids, date })).document;
    return list.list.sections[0].items.find((item) => item.uid === uid)?.input;
  };

  it('holds a missed meeting without the source once it has waited a week, and moves on', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    up = false;
    now = new Date('2026-01-22T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-02-04', 'src:song/3')]);
    expect(Object.keys((await store.readHistory(ids)).held)).toEqual(['2026-01-07', '2026-01-14']);
    now = new Date('2026-02-20T20:00:00Z');
    await apply([setCell('op-3', 'b', '2026-03-04', 'src:song/4')]);
    const held = Object.keys((await store.readHistory(ids)).held).sort();
    expect(held).toEqual(['2026-01-07', '2026-01-14', '2026-01-21', '2026-01-28', '2026-02-04', '2026-02-11']);
    const turns = [];
    for (const date of held) {
      turns.push(await played(date, 'r'));
    }
    expect(turns).toEqual(['x:1', 'x:2', 'x:3', 'x:1', 'x:2', 'x:3']);
    expect(await played('2026-01-21', 'n')).toBeUndefined();
    const warnings = events('agenda.occurrence.held_without_source');
    // 01-28 and 02-04 had lists written during the outage; 01-21 and 02-11 had none.
    expect(warnings.map((entry) => entry.data.date)).toEqual(['2026-01-21', '2026-02-11']);
    expect(warnings[0].data).toMatchObject({ seriesId: 'midweek', rowIds: ['n'] });
  });

  it('fills the missed meetings normally when it is back within the week', async () => {
    await apply([setCell('op-1', 'b', '2026-01-14', 'src:song/2')]);
    up = false;
    now = new Date('2026-01-22T20:00:00Z');
    await apply([setCell('op-2', 'b', '2026-02-04', 'src:song/3')]);
    expect(Object.keys((await store.readHistory(ids)).held)).toEqual(['2026-01-07', '2026-01-14']);
    up = true;
    now = new Date('2026-01-29T20:00:00Z');
    await apply([setCell('op-3', 'b', '2026-02-11', 'src:song/4')]);

    const held = Object.keys((await store.readHistory(ids)).held);
    expect(held).toEqual(['2026-01-07', '2026-01-14', '2026-01-21', '2026-01-28']);
    expect(events('agenda.occurrence.held_without_source')).toEqual([]);
    const turns = [];
    const sequence = [];
    for (const date of [...held, '2026-02-04']) {
      turns.push(await played(date, 'r'));
      sequence.push(await played(date, 'n'));
    }
    expect(turns).toEqual(['x:1', 'x:2', 'x:3', 'x:1', 'x:2']);
    // 01-28's list was written while the source was down, so its "next" played nothing.
    expect(sequence).toEqual(['s:1', 's:2', 's:3', undefined, 's:4']);
  });
});

describe('journal reads', () => {
  it('reads at most one journal file per command once warmed up, however many months there are', async () => {
    // A Wednesday late in each month.
    const dates = ['2026-01-28', '2026-02-25', '2026-03-25', '2026-04-29', '2026-05-27'];
    for (const [index, date] of dates.entries()) {
      now = new Date(`${date.slice(0, 8)}05T20:00:00Z`);
      await apply([setCell(`op-${index}`, 'b', date, `src:song/${index}`)]);
    }
    const original = store.readJournalMonth.bind(store);
    let reads = 0;
    store.readJournalMonth = (...args) => {
      reads += 1;
      return original(...args);
    };
    await apply([setCell('op-new', 'b', '2026-05-27', 'src:song/9')]);
    reads = 0;
    await apply([setCell('op-newer', 'b', '2026-05-27', 'src:song/8')]);
    expect(reads).toBeLessThanOrEqual(1);
    reads = 0;
    expect(await store.readJournalEntry({ ...ids, opId: 'op-1' })).toMatchObject({ op_id: 'op-1' });
    expect(reads).toBe(1);
  });
});

describe('guests the people directory does not allow', () => {
  const addGuest = (opId, id, date = '2026-01-14') => ({
    op_id: opId, type: 'add-person', id: `g-${id}`, date, person: { kind: 'guest', id },
  });
  // 'gone' is archived; 'purged' is not in the directory at all.
  const withDirectory = async (fn) => {
    const original = directory.resolve;
    directory.resolve = async ({ person }) => (person.id === 'purged' ? null : {
      display: { name: person.id, avatar: null },
      active: person.id !== 'gone',
    });
    try {
      await fn();
    } finally {
      directory.resolve = original;
    }
  };

  it('refuses add-person for an archived or unknown guest', () => withDirectory(async () => {
    const result = await apply([addGuest('op-a', 'gone'), addGuest('op-b', 'here'), addGuest('op-c', 'purged')]);
    expect(result.rejected).toEqual([
      expect.objectContaining({ op_id: 'op-a', code: 'person_archived' }),
      expect.objectContaining({ op_id: 'op-c', code: 'person_unknown' }),
    ]);
    expect(result.applied).toEqual(['op-b']);
    expect((await stored()).people.map((entry) => entry.person.id)).toEqual(['person-1', 'here']);
  }));

  it('takes a guest off a date, and marks someone always here away and back', () => withDirectory(async () => {
    await apply([addGuest('op-a', 'visitor')]);
    const user = { kind: 'user', id: 'person-1' };
    const result = await apply([
      { op_id: 'op-b', type: 'remove-person', person: { kind: 'guest', id: 'visitor' }, date: '2026-01-14' },
      { op_id: 'op-c', type: 'set-away', person: user, date: '2026-01-14', away: true },
    ]);
    expect(result.applied).toEqual(['op-b', 'op-c']);
    expect((await stored()).people).toEqual([
      expect.objectContaining({ person: user, away: ['2026-01-14'] }),
    ]);
    const back = await apply([{ op_id: 'op-d', type: 'set-away', person: user, date: '2026-01-14', away: false }]);
    expect(back.applied).toEqual(['op-d']);
    expect((await stored()).people[0].away).toBeUndefined();
  }));

  it('undoing one away keeps a later away of someone else', () => withDirectory(async () => {
    const program = await stored();
    program.people.push({ id: 'p2', person: { kind: 'user', id: 'person-2' } });
    await store.writeProgram({ ...ids, document: program });
    const away = (opId, id) => ({
      op_id: opId, type: 'set-away', person: { kind: 'user', id }, date: '2026-01-14', away: true,
    });
    await apply([away('op-a', 'person-1')]);
    await apply([away('op-b', 'person-2')]);
    const undone = await service.undo({ ...ids, opId: 'op-a', undoOpId: 'undo-a', actor: 'person-1', device: 'laptop' });
    expect(undone).toMatchObject({ applied: ['undo-a'], overwrote: [] });
    expect((await stored()).people.map((entry) => entry.away)).toEqual([undefined, ['2026-01-14']]);
    const entry = await store.readJournalEntry({ ...ids, opId: 'op-b' });
    expect(entry.target.person).toEqual({ kind: 'user', id: 'person-2' });
  }));

  it('refuses undoing a removal of a guest archived since', () => withDirectory(async () => {
    await apply([addGuest('op-a', 'later')]);
    const guest = { kind: 'guest', id: 'later' };
    await apply([{ op_id: 'op-b', type: 'remove-person', person: guest, date: '2026-01-14' }]);
    directory.resolve = async ({ person }) => ({ display: { name: person.id, avatar: null }, active: person.id !== 'later' });
    const undone = await service.undo({ ...ids, opId: 'op-b', undoOpId: 'undo-b', actor: 'person-1', device: 'laptop' });
    expect(undone.rejected).toEqual([expect.objectContaining({ op_id: 'undo-b', code: 'person_archived' })]);
    expect((await stored()).people.map((entry) => entry.person.id)).toEqual(['person-1']);
  }));

  it('refuses bringing an archived guest back from being away', () => withDirectory(async () => {
    const program = await stored();
    program.people.push({ id: 'g-gone', person: { kind: 'guest', id: 'gone' }, away: ['2026-01-14'] });
    await store.writeProgram({ ...ids, document: program });
    const gone = { kind: 'guest', id: 'gone' };
    const result = await apply([{ op_id: 'op-a', type: 'set-away', person: gone, date: '2026-01-14', away: false }]);
    expect(result.rejected).toEqual([expect.objectContaining({ op_id: 'op-a', code: 'person_archived' })]);
  }));

  it('refuses a new date for a guest archived after they were added', () => withDirectory(async () => {
    await apply([addGuest('op-a', 'later')]);
    const original = directory.resolve;
    directory.resolve = async ({ person }) => ({ display: { name: person.id, avatar: null }, active: person.id !== 'later' });
    try {
      const result = await apply([addGuest('op-b', 'later', '2026-01-21')]);
      expect(result.rejected).toEqual([expect.objectContaining({ op_id: 'op-b', code: 'person_archived' })]);
    } finally {
      directory.resolve = original;
    }
  }));

  it('refuses an undo of an undo that would bring back a guest since purged', () => withDirectory(async () => {
    directory.resolve = async ({ person }) => ({ display: { name: person.id, avatar: null }, active: true });
    await apply([addGuest('op-a', 'visitor')]);
    const undone = await service.undo({ ...ids, opId: 'op-a', undoOpId: 'undo-1', actor: 'person-1', device: 'laptop' });
    expect(undone.applied).toEqual(['undo-1']);
    expect((await stored()).people.map((entry) => entry.person.id)).toEqual(['person-1']);
    directory.resolve = async () => null;
    const redo = await service.undo({ ...ids, opId: 'undo-1', undoOpId: 'undo-2', actor: 'person-1', device: 'laptop' });
    expect(redo.rejected).toEqual([expect.objectContaining({ op_id: 'undo-2', code: 'person_unknown' })]);
    expect((await stored()).people.map((entry) => entry.person.id)).toEqual(['person-1']);
  }));
});

describe('rewriteLists (a date change, a materializer switch)', () => {
  it('writes in the series lane, so a planner save cannot interleave with it', async () => {
    const order = [];
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    service.writeLists = async () => { order.push('write:start'); await held; order.push('write:end'); };
    const writing = service.rewriteLists(ids);
    const saving = store.withSeriesLane(ids, async () => { order.push('save'); });
    await Promise.resolve();
    release();
    await Promise.all([writing, saving]);
    expect(order).toEqual(['write:start', 'write:end', 'save']);
  });
});
