import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { validateWrittenPlan } from '../domain/programContract.mjs';
import { OccurrenceWriter, buildWrittenPlan, contentDigest } from './OccurrenceWriter.mjs';
import { writtenPlanId, writtenListFile } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'midweek' };
const span = { from: '2025-12-31', until: null };
// The fixture series meets on Wednesdays: 2026-01-07, 01-14, 01-21.
const series = {
  schema: 'agenda-series/v2',
  household_id: 'home',
  series_id: 'midweek',
  revision: 0,
  title: 'Midweek',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' },
};
const setup = {
  schema: 'agenda-activity-setup/v1',
  action: 'open',
  participants: { mode: 'explicit', ids: ['p1', 'g'] },
  consumer: { id: 'game', version: 1 },
  settings: { modes: { p1: 'text' } },
};
const program = () => ({
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'midweek',
  revision: 4,
  metadata: { fixed_order: true },
  people: [
    { id: 'p1', person: { kind: 'user', id: 'person-1' } },
    { id: 'g', person: { kind: 'guest', id: 'visitor' }, on: ['2026-01-14'] },
    { id: 'anon', anonymous: true, name: 'Friend' },
  ],
  sections: [{ uid: 'main', rows: ['a', 'b', 'c', 'd', 'r', 'n'] }],
  rows: {
    a: { title: 'Game', item: { input: 'app:game', action: 'Open' }, rule: { kind: 'repeat' }, span, setup },
    b: {
      title: 'Song',
      label: 'Opening',
      item: { shuffle: false },
      rule: { kind: 'pick', when_empty: 'hold' },
      span,
      cells: { '2026-01-07': { input: 'src:song/1' } },
    },
    c: { title: 'Off', item: { input: 'src:off' }, rule: { kind: 'repeat' }, span, off_from: '2025-12-31' },
    d: {
      title: 'Later',
      item: { input: 'src:later' },
      rule: { kind: 'repeat' },
      span: { from: '2026-01-21', until: null },
    },
    r: { title: 'Turn', item: { action: 'Open' }, rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, span },
    n: { title: 'Next', item: {}, rule: { kind: 'next', within: 'src:box' }, span },
  },
  occurrences: {},
});

const directory = {
  resolve: async ({ person }) => {
    if (person.id === 'person-1') {
      return { display: { name: 'One', avatar: { kind: 'user-avatar', userId: 'person-1' } } };
    }
    return null;
  },
};
const sequenceSource = { sequence: async () => ({ ids: ['s:1', 's:2'], title: 'Box' }) };
const logs = [];
const logger = {
  info: (event, data) => logs.push({ level: 'info', event, data }),
  warn: (event, data) => logs.push({ level: 'warn', event, data }),
};

let dir;
let store;
let writer;
const now = new Date('2026-01-05T20:00:00Z');
const seriesDir = () => path.join(dir, 'agendas', 'series', 'midweek');
const occurrence = async (date) => (await store.readOccurrence({ ...ids, date }))?.document;
const items = (plan) => plan.list.sections[0].items;
const item = (plan, uid) => items(plan).find((entry) => entry.uid === uid);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  logs.length = 0;
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  writer = new OccurrenceWriter({ store, directory, sequenceSource, clock: () => now, logger });
  mkdirSync(seriesDir(), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document: program() });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('writeOpen', () => {
  it('writes valid lists for the current and the next meeting', async () => {
    const result = await writer.writeOpen(ids);
    expect(result.current.date).toBe('2026-01-07');
    expect(result.written).toEqual(['2026-01-07', '2026-01-14']);
    for (const date of result.written) {
      const plan = await occurrence(date);
      expect(validateWrittenPlan(plan)).toEqual({ valid: true, errors: [] });
      const expected = { plan_id: writtenPlanId(date), meeting_on: date, status: 'open', revision: 1, title: 'Midweek' };
      expect(plan).toMatchObject(expected);
      expect(plan.written_from).toEqual({ program_revision: 4, digest: contentDigest(plan) });
      expect(plan.list.metadata).toEqual({ fixed_order: true });
    }
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.written')).toHaveLength(2);
  });

  it('does not rewrite an unchanged program, and keeps the revision', async () => {
    await writer.writeOpen(ids);
    const file = path.join(seriesDir(), 'plans', writtenListFile('2026-01-07'));
    const before = readFileSync(file, 'utf8');
    const again = await writer.writeOpen(ids);
    expect(again.written).toEqual([]);
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect((await occurrence('2026-01-07')).revision).toBe(1);
  });

  it('a changed cell on the next date bumps only that list', async () => {
    await writer.writeOpen(ids);
    const changed = program();
    changed.revision = 5;
    changed.rows.b.cells['2026-01-14'] = { input: 'src:song/2' };
    await store.writeProgram({ ...ids, document: changed });
    const result = await writer.writeOpen(ids);
    expect(result.written).toEqual(['2026-01-14']);
    expect((await occurrence('2026-01-07')).revision).toBe(1);
    const next = await occurrence('2026-01-14');
    expect(next.revision).toBe(2);
    expect(item(next, 'b').input).toBe('src:song/2');
  });

  it('writes an off row unchecked and leaves an absent row out', async () => {
    await writer.writeOpen(ids);
    const plan = await occurrence('2026-01-07');
    expect(item(plan, 'c')).toMatchObject({ uid: 'c', title: 'Off', active: false });
    expect(item(plan, 'd')).toBeUndefined();
    expect(items(plan).map((entry) => entry.uid)).toEqual(['a', 'b', 'c', 'r', 'n']);
  });

  it('writes rows as list items with the row id as uid', async () => {
    await writer.writeOpen(ids);
    const plan = await occurrence('2026-01-07');
    const expected = { uid: 'b', title: 'Song', label: 'Opening', shuffle: false, input: 'src:song/1', active: true };
    expect(item(plan, 'b')).toEqual(expected);
    expect(item(plan, 'r').input).toBe('x:1');
    expect(item(plan, 'n').input).toBe('s:1');
    expect(item(await occurrence('2026-01-14'), 'n').input).toBe('s:2');
  });

  it('writes the people present on the date, with names from the directory', async () => {
    await writer.writeOpen(ids);
    const first = await occurrence('2026-01-07');
    expect(first.participants).toEqual([
      {
        id: 'p1',
        person: { kind: 'user', id: 'person-1' },
        display: { name: 'One', avatar: { kind: 'user-avatar', userId: 'person-1' } },
      },
      { id: 'anon', anonymous: true, display: { name: 'Friend', avatar: null } },
    ]);
    expect(first.activity_settings.a.participants.ids).toEqual(['p1']);
    const second = await occurrence('2026-01-14');
    expect(second.participants.map((entry) => entry.id)).toEqual(['p1', 'g', 'anon']);
    expect(second.participants[1].display).toEqual({ name: 'visitor', avatar: null });
    expect(second.activity_settings.a.participants.ids).toEqual(['p1', 'g']);
  });

  it('leaves someone away out of that date only, and out of its players', async () => {
    const awayOnce = program();
    awayOnce.people[0] = { ...awayOnce.people[0], away: ['2026-01-14'] };
    await store.writeProgram({ ...ids, document: awayOnce });
    await writer.writeOpen(ids);
    const first = await occurrence('2026-01-07');
    expect(first.participants.map((entry) => entry.id)).toEqual(['p1', 'anon']);
    const second = await occurrence('2026-01-14');
    expect(second.participants.map((entry) => entry.id)).toEqual(['g', 'anon']);
    expect(second.activity_settings.a.participants.ids).toEqual(['g']);
    expect(validateWrittenPlan(second)).toEqual({ valid: true, errors: [] });
  });

  it('never rewrites a held list', async () => {
    await writer.writeOpen(ids);
    const held = { ...(await occurrence('2026-01-07')), status: 'held' };
    await store.writeOccurrence({ ...ids, plan: held });
    const changed = program();
    changed.rows.a.item.input = 'app:other';
    await store.writeProgram({ ...ids, document: changed });
    const result = await writer.writeOpen(ids);
    expect(result.written).toEqual(['2026-01-14']);
    expect(item(await occurrence('2026-01-07'), 'a').input).toBe('app:game');
  });

  it('rewrites a hand-edited list from the program and says so', async () => {
    await writer.writeOpen(ids);
    const file = path.join(seriesDir(), 'plans', writtenListFile('2026-01-07'));
    writeFileSync(file, readFileSync(file, 'utf8').replace('src:song/1', 'src:song/9'));
    const result = await writer.writeOpen(ids);
    expect(result.written).toEqual(['2026-01-07']);
    expect(item(await occurrence('2026-01-07'), 'b').input).toBe('src:song/1');
    expect(logs.some((entry) => entry.event === 'agenda.plan.external_write')).toBe(true);
  });

  it('continues rules from the last held meeting', async () => {
    const plansDir = path.join(seriesDir(), 'plans');
    mkdirSync(plansDir, { recursive: true });
    const heldPlan = {
      schema: 'agenda-plan/v1',
      plan_id: 'old-1',
      list: { sections: [{ uid: 's', items: [{ uid: 'old-r', input: 'x:2' }, { uid: 'old-n', input: 's:1' }] }] },
    };
    writeFileSync(path.join(plansDir, 'old-1.yml'), yaml.dump(heldPlan));
    const history = { held: { '2025-12-31': { plan_id: 'old-1', rows: { r: 'old-r', n: 'old-n' } } }, aliases: {} };
    await store.writeHistory({ ...ids, history });
    await writer.writeOpen(ids);
    const plan = await occurrence('2026-01-07');
    expect(item(plan, 'r').input).toBe('x:3');
    expect(item(plan, 'n').input).toBe('s:2');
  });

  it('writes nothing for a series that has no program', async () => {
    rmSync(path.join(seriesDir(), 'program.yml'));
    expect(await writer.writeOpen(ids)).toBeNull();
  });
});

describe('content sequences', () => {
  it('asks the source once a minute at most', async () => {
    let calls = 0;
    let clock = new Date('2026-01-05T20:00:00Z');
    const counting = {
      sequence: async () => {
        calls += 1;
        return { ids: ['s:1', 's:2'], title: 'Box' };
      },
    };
    const cached = new OccurrenceWriter({ store, directory, sequenceSource: counting, clock: () => clock, logger });
    await cached.writeOpen(ids);
    await cached.writeOpen(ids);
    expect(calls).toBe(1);
    clock = new Date('2026-01-05T20:01:01Z');
    await cached.writeOpen(ids);
    expect(calls).toBe(2);
  });

  it('keeps the written lists when the source fails, and warns once with the series', async () => {
    await writer.writeOpen(ids);
    const before = await occurrence('2026-01-07');
    const broken = {
      sequence: async () => {
        throw Object.assign(new Error('down'), { code: 'unavailable' });
      },
    };
    const failing = new OccurrenceWriter({ store, directory, sequenceSource: broken, clock: () => now, logger });
    const result = await failing.writeOpen(ids);
    expect(result.written).toEqual([]);
    expect(await occurrence('2026-01-07')).toEqual(before);
    const warnings = logs.filter((entry) => entry.event === 'agenda.program.sequence_unavailable');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].data).toMatchObject({ seriesId: 'midweek', rowIds: ['n'], code: 'unavailable' });
  });
});

describe('a content source that fails', () => {
  const broken = {
    sequence: async () => {
      throw Object.assign(new Error('down'), { code: 'unavailable' });
    },
  };

  it('keeps the written item of the failing row and applies every other change', async () => {
    await writer.writeOpen(ids);
    expect(item(await occurrence('2026-01-07'), 'n').input).toBe('s:1');
    const changed = program();
    changed.rows.b.cells['2026-01-07'] = { input: 'src:song/9' };
    await store.writeProgram({ ...ids, document: changed });
    const failing = new OccurrenceWriter({ store, directory, sequenceSource: broken, clock: () => now, logger });
    await failing.writeOpen(ids);
    const list = await occurrence('2026-01-07');
    expect(item(list, 'b').input).toBe('src:song/9');
    expect(item(list, 'n').input).toBe('s:1');
  });

  it('writes a failing row with nothing to play when it had no written item', async () => {
    const failing = new OccurrenceWriter({ store, directory, sequenceSource: broken, clock: () => now, logger });
    await failing.writeOpen(ids);
    expect(item(await occurrence('2026-01-07'), 'n').input).toBeUndefined();
    expect(item(await occurrence('2026-01-07'), 'a').input).toBe('app:game');
  });
});

describe('buildWrittenPlan', () => {
  it('keeps the previous revision when the content is the same', async () => {
    const row = { rowId: 'a', state: 'on', item: { input: 'app:game', action: 'Open' } };
    const column = { date: '2026-01-07', rows: [row] };
    const first = await buildWrittenPlan({ series, program: program(), column, previous: null, directory });
    const previous = { ...first, revision: 7 };
    const later = { ...program(), revision: 9 };
    const same = await buildWrittenPlan({ series, program: later, column, previous, directory });
    expect(same.revision).toBe(7);
    const otherColumn = { ...column, rows: [{ ...column.rows[0], state: 'off' }] };
    const changed = await buildWrittenPlan({ series, program: program(), column: otherColumn, previous, directory });
    expect(changed.revision).toBe(8);
    expect(changed.activity_settings).toEqual({});
  });

  it('a bonus meeting\'s list (Phase 9) is named by its own id, and an off row with nothing to play carries no action', async () => {
    const rows = [
      { rowId: 'a', state: 'on', item: { input: 'app:game', action: 'Open' } },
      // An off item of the series has no value on a bonus: an action with nothing to act on is never written.
      { rowId: 'b', state: 'off', item: { action: 'Display' } },
    ];
    const column = { date: '2026-01-09', occurrenceId: 'midweek/2026-01-09-1', bonus: true, rows };
    const plan = await buildWrittenPlan({ series, program: program(), column, previous: null, directory });
    expect(plan.plan_id).toBe(writtenPlanId('2026-01-09', 'midweek', 1));
    const items = plan.list.sections.flatMap((section) => section.items);
    expect(items.find((entry) => entry.uid === 'b')).not.toHaveProperty('action');
    expect(validateWrittenPlan(plan)).toMatchObject({ valid: true });
  });

  it('an on row with an action and nothing to play is written without the action, and says so', async () => {
    const warned = [];
    const logger = { warn: (event, data) => warned.push({ event, data }) };
    const rows = [{ rowId: 'a', state: 'on', item: { action: 'Open' } }, { rowId: 'b', state: 'off', item: { action: 'Display' } }];
    const reported = new Set();
    const build = (column) => buildWrittenPlan({ series, program: program(), column, previous: null, directory, logger, reported });
    const plan = await build({ date: '2026-01-07', rows });
    expect(plan.list.sections.flatMap((section) => section.items).find((entry) => entry.uid === 'a')).not.toHaveProperty('action');
    // Only the on row is news: an off row with no value is expected on a bonus meeting.
    expect(warned).toEqual([{ event: 'agenda.occurrence.action_without_value', data: { seriesId: 'midweek', date: '2026-01-07', occurrenceId: null, rows: ['a'] } }]);
    // Once per series, date and row: every job pass builds the list again, and says nothing new.
    await build({ date: '2026-01-07', rows });
    expect(warned).toHaveLength(1);
    await build({ date: '2026-01-14', rows });
    expect(warned.map((entry) => entry.data.date)).toEqual(['2026-01-07', '2026-01-14']);
  });
});
