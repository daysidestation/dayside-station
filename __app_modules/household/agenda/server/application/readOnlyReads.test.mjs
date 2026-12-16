/**
 * Reads never write or lock (Phase 3, still so on the series files): opening
 * the planner's table or the screen menu leaves the data tree byte-for-byte
 * as it was and never waits on the series' serialisation. Closing passed
 * meetings belongs to the job (CloseDueOccurrences).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgendaContentAdapter } from '../adapters/AgendaContentAdapter.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaMenuProjector } from './AgendaMenuProjector.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { treeFingerprint } from '../testing/treeFingerprint.mjs';
import {
  createSeriesCommands, createSeriesRuntime, fakeDirectory, heldOccurrencePlain, seriesPlain, writeOccurrenceFile, writeSeriesFile,
} from '../testing/seriesRuntime.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
// Meets on Sundays (2030-01-06 is one); a meeting date has passed at 03:00 UTC the day after.
const span = { from: '2029-12-30' };
const series = (overrides = {}) => seriesPlain({
  id: 'series-a', day: 'sunday',
  sections: [{ id: 'main', title: '', items: ['item-a', 'turn'] }],
  items: [
    { id: 'item-a', title: 'Item A', target: 'app:item-a', action: 'Open', rule: { kind: 'repeat' }, availability: { span } },
    { id: 'turn', title: 'Turn', rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, availability: { span } },
  ],
  standing: ['user:parent-1'],
  ...overrides,
});

const logs = [];
const logger = {
  info: (event, data) => logs.push({ event, data }),
  warn: (event, data) => logs.push({ event, data }),
  error: (event, data) => logs.push({ event, data }),
  debug: () => {},
};

let dir;
let now;
let runtime;
let service;
let commands;
const clock = () => now;
const inputs = (column) => column.rows.map((row) => [row.rowId, row.item.input ?? null]);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-reads-'));
  logs.length = 0;
  runtime = createSeriesRuntime({ dir, clock, logger, directory: fakeDirectory(['user:parent-1']) });
  service = runtime.service;
  commands = createSeriesCommands({ dir, runtime, clock, logger, people: ['user:parent-1'] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 2029-12-30 closed held (turn x:3); it is now Monday noon, past 2030-01-06's rollover, and the job has not closed it. */
function passedNotClosed() {
  writeSeriesFile(dir, series());
  writeOccurrenceFile(dir, heldOccurrencePlain({ date: '2029-12-30', values: { 'item-a': 'app:item-a', turn: 'x:3' } }));
  now = new Date('2030-01-07T12:00:00Z');
}

describe('the planner table', () => {
  it('writes nothing', async () => {
    passedNotClosed();
    const before = treeFingerprint(dir);
    await service.table(ids);
    expect(treeFingerprint(dir)).toEqual(before);
  });

  it('shows a passed, not-yet-closed date as it resolves, without writing (Review Focus 3)', async () => {
    passedNotClosed();
    const before = treeFingerprint(dir);
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(treeFingerprint(dir)).toEqual(before);

    const [passed, open] = table.columns;
    expect(passed).toMatchObject({ date: '2030-01-06', held: true, pendingHold: true });
    expect(inputs(passed)).toEqual([['item-a', 'app:item-a'], ['turn', 'x:1']]);
    expect(open).toMatchObject({ date: '2030-01-13', held: false });
    expect(open.rows.find((row) => row.rowId === 'turn').item.input).toBe('x:2');

    // Once the job has closed it held, the table shows what it froze, without the pending mark.
    await commands.launched('home', 'series-a/2030-01-06', '2030-01-06T19:00:00Z');
    await commands.closing.execute(ids);
    const after = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(after.columns[0].pendingHold).toBeUndefined();
    expect(inputs(after.columns[0])).toEqual(inputs(passed));
    expect(after.columns[1]).toEqual(open);
  });

  it('shows a run of passed dates as the job will close them, each turn moving once, and leaves the closing to the job', async () => {
    passedNotClosed();
    now = new Date('2030-01-14T12:00:00Z');
    const before = treeFingerprint(dir);
    const table = await service.table({ ...ids, from: '2030-01-06', count: 3 });
    expect(treeFingerprint(dir)).toEqual(before);
    expect(table.columns.map((column) => [column.date, column.held, column.pendingHold ?? false])).toEqual([
      ['2030-01-06', true, true], ['2030-01-13', true, true], ['2030-01-20', false, false],
    ]);
    expect(table.columns.map((column) => column.rows.find((row) => row.rowId === 'turn').item.input)).toEqual(['x:1', 'x:2', 'x:3']);

    // Closed held by the job, the dates read the same and the open date after them follows on.
    await commands.launched('home', 'series-a/2030-01-06', '2030-01-06T19:00:00Z');
    await commands.launched('home', 'series-a/2030-01-13', '2030-01-13T19:00:00Z');
    await commands.closing.execute(ids);
    const after = await service.table({ ...ids, from: '2030-01-06', count: 3 });
    expect(after.columns.map(inputs)).toEqual(table.columns.map(inputs));
    expect(after.columns[2]).toEqual(table.columns[2]);
  });

  it('reads a change of meeting day from its rule, and writes nothing', async () => {
    // Sundays, then Mondays from 2030-01-07.
    writeSeriesFile(dir, series({
      recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday' }, { frequency: 'weekly', day: 'monday', since: '2030-01-07' }] },
    }));
    now = new Date('2030-01-03T12:00:00Z');
    const before = treeFingerprint(dir);
    const table = await service.table(ids);
    expect(table.current.date).toBe('2030-01-07');
    expect(treeFingerprint(dir)).toEqual(before);
  });

  it('resolves while the series is held by a command', async () => {
    passedNotClosed();
    let release;
    const held = commands.serialization.run(ids, () => new Promise((resolve) => { release = resolve; }));
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('table waited for the series')), 1000));
      const table = await Promise.race([service.table(ids), timeout]);
      expect(table.columns.length).toBeGreaterThan(0);
    } finally {
      release?.();
      await held;
    }
  });
});

describe('the screen menu', () => {
  it('writes nothing, even with passed meetings not yet closed', async () => {
    passedNotClosed();
    const projector = new AgendaMenuProjector({
      listProjector: new ListMenuProjector(),
      codec: new AgendaLaunchRefCodec(),
      resolveTarget: async () => ({ kind: 'content' }),
      logger,
    });
    const adapter = new AgendaContentAdapter({
      lists: runtime.lists, projector, clock, logger, householdId: 'home',
      programs: { store: runtime.store, service },
      resolveHousehold: async () => 'home',
    });
    const before = treeFingerprint(dir);
    const served = await adapter.getList('agenda:series-a', { viewer: {}, participantLaunchVersion: 1 });
    expect(served.title).toBe('Series A · Sun Jan 13');
    expect(treeFingerprint(dir)).toEqual(before);
  });
});
