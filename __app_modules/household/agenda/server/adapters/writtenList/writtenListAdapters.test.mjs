import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../YamlProgramStore.mjs';
import { WrittenListSchedule } from './WrittenListSchedule.mjs';
import { WrittenListContents, WrittenListPresentation } from './WrittenListContents.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { writtenPlanId } from '../../testing/writtenListIds.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const DAY = WEEKDAYS[new Date('2030-01-06T00:00:00Z').getUTCDay()];

const series = (extra = {}) => ({
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 1, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: DAY, rollover: '03:00', since: '2030-01-06' },
  ...extra,
});
const program = () => ({
  schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 1,
  people: [{ id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } }],
  sections: [{ uid: 'main', rows: ['row-a', 'row-b'] }],
  rows: {
    'row-a': { title: 'A', item: { input: 'song:1' }, rule: { kind: 'repeat' }, span: { from: '2030-01-06', until: null }, cells: { '2030-01-13': { input: 'song:9', once: true } } },
    'row-b': { title: 'B', item: { input: 'video:1' }, rule: { kind: 'repeat' }, span: { from: '2030-01-06', until: null } },
  },
  occurrences: { '2030-01-20': { skipped: true }, '2030-01-27': { held_on: '2030-01-28' } },
});
const list = (date, status = 'held') => ({
  schema: 'agenda-plan/v2', plan_id: writtenPlanId(date), series_id: 'series-a', household_id: 'home', meeting_on: date,
  revision: 1, status, written_from: { program_revision: 1, digest: 'sha256:x' }, title: 'Series A',
  participants: [
    { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' }, display: { name: 'Parent 1', avatar: { kind: 'user-avatar', userId: 'parent-1' } } },
    { id: 'slot-1', anonymous: true, display: { name: 'Someone', avatar: null } },
  ],
  list: {
    title: 'Series A',
    sections: [{ uid: 'main', items: [
      { uid: 'row-a', title: 'A', label: 'First', image: '/media/img/a.jpg', input: 'song:9', active: true },
      { uid: 'row-b', title: 'B', input: 'video:1', active: false },
    ] }],
  },
  activity_settings: {},
});

let dir;
let store;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'series-a');
const write = (rel, document) => {
  mkdirSync(path.dirname(path.join(seriesDir(), rel)), { recursive: true });
  writeFileSync(path.join(seriesDir(), rel), yaml.dump(document));
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-written-'));
  store = new YamlProgramStore({ pathForHousehold: () => dir });
  write('series.yml', series());
  write('program.yml', program());
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('WrittenListSchedule', () => {
  it('reads the recurrence and the planner\'s skips and moves', async () => {
    const schedule = await new WrittenListSchedule({ store }).read(ids);
    expect(schedule.active).toBe(true);
    expect(schedule.recurrence).toMatchObject({ timezone: 'America/Los_Angeles', rolloverTime: '03:00' });
    expect(schedule.recurrence.startsOn.toString()).toBe('2030-01-06');
    expect(Object.fromEntries(schedule.facts)).toEqual({
      '2030-01-20': { skipped: true, movedTo: null },
      '2030-01-27': { skipped: false, movedTo: '2030-01-28' },
    });
  });

  it('the legacy held history sets no catch-up floor on the schedule (Phase 9 held read switch)', async () => {
    write('history.yml', { held: {
      '2030-01-06': { plan_id: writtenPlanId('2030-01-06'), rows: {} },
      '2030-01-13': { plan_id: writtenPlanId('2030-01-13'), rows: {} },
      '2030-01-20': { plan_id: writtenPlanId('2030-01-20'), rows: {} },
    }, aliases: {} });
    const schedule = await new WrittenListSchedule({ store }).read(ids);
    expect(schedule).not.toHaveProperty('heldThrough');
    expect(Object.keys(schedule).sort()).toEqual(['active', 'facts', 'recurrence']);
  });

  it('a series still on weekly plans, or missing, has no schedule; an archived one is inactive', async () => {
    const schedule = new WrittenListSchedule({ store });
    expect(await schedule.read({ householdId: 'home', seriesId: 'series-b' })).toBeNull();
    write('series.yml', series({ status: 'archived' }));
    expect((await schedule.read(ids)).active).toBe(false);
    write('series.yml', { ...series(), schema: 'agenda-series/v1' });
    expect(await schedule.read(ids)).toBeNull();
  });
});

describe('WrittenListContents', () => {
  it('a held list gives its items in order, once flags from the program, and its named people', async () => {
    write(`plans/${writtenPlanId('2030-01-13')}.yml`, list('2030-01-13'));
    const contents = await new WrittenListContents({ store }).read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') });
    expect(contents).toEqual({
      items: [
        { itemId: 'row-a', title: 'A', label: 'First', image: '/media/img/a.jpg', value: 'song:9', once: true },
        { itemId: 'row-b', title: 'B', once: false },
      ],
      participants: [{ ref: 'user:parent-1', display: { name: 'Parent 1', avatar: { kind: 'user-avatar', userId: 'parent-1' } } }],
    });
    const shown = await new WrittenListPresentation().present({ householdId: 'home', items: contents.items });
    expect(shown).toEqual([{ itemId: 'row-a', title: 'A', label: 'First', image: '/media/img/a.jpg' }, { itemId: 'row-b', title: 'B' }]);
  });

  it('waits (null) while the list is still open or not written', async () => {
    const contents = new WrittenListContents({ store });
    expect(await contents.read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') })).toBeNull();
    write(`plans/${writtenPlanId('2030-01-13')}.yml`, list('2030-01-13', 'open'));
    expect(await contents.read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') })).toBeNull();
  });
});
