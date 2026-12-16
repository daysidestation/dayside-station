/**
 * The planner's reads over the series files (Phase 10): the table (held
 * columns from the closed date files, open columns resolved from the series
 * and its date files), the held values, skips, a broken date file and a
 * content source that is down when a meeting closes. Edits are series
 * commands (ApplyCommands) and closing is the job's (CloseDueOccurrences);
 * both are wired here as composition wires them.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OccurrenceId } from '../domain/ids.mjs';
import { AgendaProgramService } from './AgendaProgramService.mjs';
import {
  createSeriesCommands, createSeriesRuntime, fakeDirectory, heldOccurrencePlain, seriesPlain, writeOccurrenceFile, writeSeriesFile,
} from '../testing/seriesRuntime.mjs';

const ids = { householdId: 'home', seriesId: 'midweek' };
const span = { from: '2025-12-31' };
// Meets on Wednesdays: 2025-12-31, 2026-01-07, 01-14, 01-21.
const series = (extra = []) => seriesPlain({
  id: 'midweek', day: 'wednesday', timezone: 'America/Los_Angeles', title: 'Midweek',
  sections: [{ id: 'main', title: '', items: ['a', 'b', 'r', ...extra.map((item) => item.id)] }],
  items: [
    { id: 'a', title: 'Game', target: 'app:game', action: 'Open', rule: { kind: 'repeat' }, availability: { span } },
    { id: 'b', title: 'Song', rule: { kind: 'pick', when_empty: 'hold' }, availability: { span } },
    { id: 'r', title: 'Turn', rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, availability: { span } },
    ...extra,
  ],
  standing: ['user:person-1'],
});
const occurrencePlain = (date, fields = {}) => ({ schema: 'agenda-occurrence/v1', version: 1, id: `midweek/${date}`, origin: 'recurring', status: 'planned', ...fields });
const pick = (value) => ({ selection: { value, mode: 'carry' } });

const logs = [];
const logger = {
  info: (event, data) => logs.push({ level: 'info', event, data }),
  warn: (event, data) => logs.push({ level: 'warn', event, data }),
  error: (event, data) => logs.push({ level: 'error', event, data }),
  debug: () => {},
};
const events = (name) => logs.filter((entry) => entry.event === name);

let dir;
let now;
let runtime;
let service;
let commands;
let sequenceSource;
const clock = () => now;
let opCount = 0;

function wire({ playability = null, after = null } = {}) {
  runtime = createSeriesRuntime({ dir, clock, logger, directory: fakeDirectory(['user:person-1']), sequenceSource, playability });
  if (after) {
    // The read deadline runs on the application scheduler, as composition passes it.
    runtime.service = new AgendaProgramService({ store: runtime.store, lists: runtime.lists, heldState: runtime.heldState, clock, logger, playability, after });
  }
  service = runtime.service;
  commands = createSeriesCommands({ dir, runtime, clock, logger, people: ['user:person-1'] });
}

/** A series command batch, as the planner sends it. */
const apply = (...batch) => {
  opCount += 1;
  return commands.apply.execute({ ...ids, opId: `op-${opCount}`, commands: batch });
};
const onDate = (date, command) => ({ aggregate: `midweek/${date}`, ...command });
/** The job's closing pass at an instant. */
const pass = async (at) => {
  now = new Date(at);
  return commands.closing.execute(ids);
};
const listItem = async (date, itemId) => {
  const found = await runtime.lists.read({ ...ids, date });
  const item = found?.document.list.sections.flatMap((section) => section.items).find((entry) => entry.uid === itemId);
  // A list is read through the list codec, as a screen reads it: a plain value plays as `play.contentId`.
  return item?.input ?? item?.play?.contentId;
};
const occurrence = (date) => runtime.occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.of('midweek', date) });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  logs.length = 0;
  opCount = 0;
  now = new Date('2026-01-05T20:00:00Z');
  sequenceSource = { sequence: async () => ({ ids: [], title: 'None' }) };
  writeSeriesFile(dir, series());
  // The song picked for 2026-01-07, in its date file.
  writeOccurrenceFile(dir, occurrencePlain('2026-01-07', { itemChanges: { b: pick('src:song/1') } }));
  wire();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('table', () => {
  beforeEach(() => {
    // 2025-12-31 closed held: the game and turn x:2 played; the song showed and played nothing.
    writeOccurrenceFile(dir, heldOccurrencePlain({ seriesId: 'midweek', date: '2025-12-31', values: { a: 'app:game', b: null, r: 'x:2' } }));
  });

  it('shows held dates from their closed files and open dates from the series', async () => {
    const table = await service.table({ ...ids, from: '2025-12-24', count: 4 });
    expect(table.planner).toBe('series');
    expect(table.revision).toBeUndefined();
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
      ['b', 'off', 'held', undefined],
      ['r', 'on', 'held', 'x:2'],
    ]);
    expect(held.rows[0].item.uid).toBeUndefined();
    const open = table.columns[2];
    expect(open.rows.find((row) => row.rowId === 'r').item.input).toBe('x:3');
    expect(open.rows.find((row) => row.rowId === 'b').item.input).toBe('src:song/1');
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
    wire({ playability });
    const table = await service.table({ ...ids, from: '2025-12-31', count: 3 });
    const cellOf = (date, rowId) => table.columns.find((column) => column.date === date)
      .rows.find((row) => row.rowId === rowId);
    expect(cellOf('2026-01-07', 'b').flags).toContain('cannot_play');
    expect(cellOf('2026-01-07', 'a').flags).not.toContain('cannot_play');
    // Held dates are not checked; a second read uses the cached answers.
    expect(asked).not.toContain('x:2');
    const count = asked.length;
    await service.table({ ...ids, from: '2025-12-31', count: 3 });
    expect(asked.length).toBe(count);
  });

  it('a source that never answers neither holds a save nor the read, and is not flagged', async () => {
    const playability = { canPlay: () => new Promise(() => {}) };
    const after = (ms, task) => { const timer = setTimeout(task, ms); return () => clearTimeout(timer); };
    wire({ playability, after });
    const started = Date.now();
    const reading = service.table({ ...ids, from: '2025-12-31', count: 3 });
    // A save made while the read waits on the source goes through at once.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const saveStarted = Date.now();
    await apply(onDate('2026-01-14', { type: 'changeItem', itemId: 'b', change: pick('src:song/2') }));
    expect(Date.now() - saveStarted).toBeLessThan(500);
    const table = await reading;
    expect(Date.now() - started).toBeLessThan(2000);
    const flagged = table.columns.flatMap((column) => column.rows).filter((row) => row.flags?.includes('cannot_play'));
    expect(flagged).toEqual([]);
  });

  it('reports the last held value of each row', async () => {
    expect(await service.heldValues(ids)).toEqual({ a: 'app:game', r: 'x:2' });
  });
});

describe('skipping the current meeting', () => {
  const skip = (skipped) => apply(onDate('2026-01-07', { type: skipped ? 'skip' : 'unskip' }));

  it('does not count the skipped meeting as played, and has no list once its date has passed', async () => {
    expect(await listItem('2026-01-07', 'r')).toBe('x:1');
    await skip(true);
    await pass('2026-01-08T20:00:00Z');
    expect((await occurrence('2026-01-07')).status).toBe('skipped');
    expect(await runtime.lists.heldDates(ids)).toEqual([]);
    expect(await runtime.lists.read({ ...ids, date: '2026-01-07' })).toBeNull();
    expect(await listItem('2026-01-14', 'r')).toBe('x:1');
    const table = await service.table({ ...ids, from: '2026-01-07', count: 2 });
    expect(table.columns[0]).toMatchObject({ date: '2026-01-07', skipped: true, rows: [] });
    expect(table.columns[1].rows.find((row) => row.rowId === 'r').item.input).toBe('x:1');
  });

  it('un-skipping before the date passes is the same as never skipping', async () => {
    const never = await service.table({ ...ids, from: '2026-01-07', count: 3 });
    await skip(true);
    await skip(false);
    const restored = await service.table({ ...ids, from: '2026-01-07', count: 3 });
    expect(restored.columns).toEqual(never.columns);
    expect(await listItem('2026-01-07', 'r')).toBe('x:1');
    expect(await listItem('2026-01-14', 'r')).toBe('x:2');
  });

  it('skipping a later meeting leaves the current one and moves its turn to the next', async () => {
    await apply(onDate('2026-01-14', { type: 'skip' }));
    const table = await service.table({ ...ids, from: '2026-01-07', count: 3 });
    expect(table.columns[1]).toMatchObject({ date: '2026-01-14', skipped: true, rows: [] });
    const turns = [table.columns[0], table.columns[2]].map((column) => column.rows.find((row) => row.rowId === 'r').item.input);
    expect(turns).toEqual(['x:1', 'x:2']);
    expect(await listItem('2026-01-07', 'r')).toBe('x:1');
  });

  it('cannot be un-skipped once its date has passed and closed', async () => {
    await skip(true);
    await pass('2026-01-08T20:00:00Z');
    await expect(skip(false)).rejects.toMatchObject({ code: 'occurrence_closed' });
    expect((await occurrence('2026-01-07')).status).toBe('skipped');
  });
});

describe('a date file broken by hand', () => {
  const breakFile = (date) => writeFileSync(path.join(dir, 'agendas', 'midweek', `${date.replaceAll('-', '')}.yml`), 'schema: agenda-occurrence/v1\nversion: [');

  it('a broken closed file is left out of the held state and logged, and never fails the table', async () => {
    writeOccurrenceFile(dir, heldOccurrencePlain({ seriesId: 'midweek', date: '2025-12-31', values: { a: 'app:game', r: 'x:2' } }));
    breakFile('2025-12-31');
    const table = await service.table({ ...ids, from: '2025-12-31', count: 2 });
    expect(table.columns[0]).toMatchObject({ date: '2025-12-31', held: true, rows: [] });
    expect(events('agenda.held.closed_unreadable').map((entry) => entry.data.occurrenceId)).toEqual(['midweek/2025-12-31']);
  });

  it('a broken open file never fails the table', async () => {
    breakFile('2026-01-07');
    expect((await service.table(ids)).columns).toHaveLength(9);
  });
});

describe('a content source that is down when a meeting closes', () => {
  let up;
  beforeEach(() => {
    up = true;
    sequenceSource = {
      sequence: async () => {
        if (!up) {
          throw Object.assign(new Error('down'), { code: 'unavailable' });
        }
        return { ids: ['s:1', 's:2', 's:3', 's:4', 's:5', 's:6'], title: 'Box' };
      },
    };
    writeSeriesFile(dir, series([{ id: 'n', title: 'Next', rule: { kind: 'next', within: 'src:box' }, availability: { span } }]));
    // The meeting before closed held (the turn x:3), as the closing job left it.
    writeOccurrenceFile(dir, heldOccurrencePlain({ seriesId: 'midweek', date: '2025-12-31', values: { a: 'app:game', r: 'x:3' } }));
    wire();
  });

  it('waits for the source, then closes held without it once it has waited a week', async () => {
    await commands.launched('home', 'midweek/2026-01-07', '2026-01-08T03:30:00Z');
    up = false;
    // The lists' one-minute sequence cache is per runtime: a fresh one sees the outage.
    wire();
    const first = await pass('2026-01-08T20:00:00Z');
    expect(first.waiting).toEqual(['midweek/2026-01-07']);
    expect((await occurrence('2026-01-07')).isClosed).toBe(false);
    const later = await pass('2026-01-16T20:00:00Z');
    expect(later.closed[0]).toMatchObject({ occurrenceId: 'midweek/2026-01-07', outcome: 'held' });
    const held = (await occurrence('2026-01-07')).held;
    expect(held.items.find((item) => item.itemId === 'r').value).toBe('x:1');
    expect(held.items.find((item) => item.itemId === 'n').value).toBeUndefined();
    const warnings = events('agenda.occurrence.held_without_source');
    expect(warnings[0].data).toMatchObject({ seriesId: 'midweek', date: '2026-01-07', rowIds: ['n'] });
  });

  it('closes held normally when the source is back within the week', async () => {
    await commands.launched('home', 'midweek/2026-01-07', '2026-01-08T03:30:00Z');
    up = false;
    wire();
    expect((await pass('2026-01-08T20:00:00Z')).waiting).toEqual(['midweek/2026-01-07']);
    up = true;
    wire();
    const back = await pass('2026-01-09T20:00:00Z');
    expect(back.closed[0]).toMatchObject({ occurrenceId: 'midweek/2026-01-07', outcome: 'held' });
    const held = (await occurrence('2026-01-07')).held;
    expect(held.items.find((item) => item.itemId === 'n').value).toBe('s:1');
    expect(events('agenda.occurrence.held_without_source')).toEqual([]);
  });
});
