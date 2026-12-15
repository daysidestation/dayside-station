import { afterEach, expect, it } from 'vitest';
import yaml from 'js-yaml';
import step from './2026-12-15-backfill-closed-occurrences.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';
import { OccurrenceId } from '../../../domain/ids.mjs';
import { writtenListFile, writtenPlanId } from '../../../testing/writtenListIds.mjs';
import { WEEKDAYS } from '../../../../portable/occurrences.mjs';

const HOUSEHOLD = 'h';
const DAY = WEEKDAYS[new Date('2029-12-30T00:00:00Z').getUTCDay()];
const series = {
  schema: 'agenda-series/v2', household_id: HOUSEHOLD, series_id: 'series-a', revision: 1, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: DAY, rollover: '03:00', since: '2029-12-30' },
};
const program = {
  schema: 'agenda-program/v1', household_id: HOUSEHOLD, series_id: 'series-a', revision: 3, people: [],
  sections: [{ uid: 'main', rows: ['row-a', 'row-b'] }],
  rows: {
    'row-a': { title: 'A', item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, span: { from: '2029-12-01', until: null }, cells: { '2030-01-06': { input: 'x:9', once: true } } },
    'row-b': { title: 'B', item: { input: 'video:1' }, rule: { kind: 'repeat' }, span: { from: '2029-12-01', until: null } },
  },
  occurrences: { '2030-01-06': { held_on: '2030-01-07' }, '2030-01-13': { skipped: true } },
};
// A weekly plan held before the series moved to written lists: its own item uids.
const weekly = {
  schema: 'agenda-plan/v1', plan_id: 'weekly-1', series_id: 'series-a', household_id: HOUSEHOLD, week_of: '2029-12-24',
  participants: [{ id: 'p-1', person: { kind: 'user', id: 'parent-1' }, display: { name: 'Parent 1', avatar: null } }],
  list: { sections: [{ uid: 's', items: [
    { uid: 'w-a', title: 'A', image: '/media/img/a.jpg', input: 'x:1', active: true },
    { uid: 'w-b', title: 'B', input: 'video:1', active: false },
  ] }] },
};
const written = (date, input) => ({
  schema: 'agenda-plan/v2', plan_id: writtenPlanId(date), series_id: 'series-a', household_id: HOUSEHOLD, meeting_on: date, revision: 1, status: 'held',
  participants: [
    { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' }, display: { name: 'Parent 1', avatar: { kind: 'user-avatar', userId: 'parent-1' } } },
    { id: 'slot-1', anonymous: true, display: { name: 'Someone', avatar: null } },
  ],
  list: { sections: [{ uid: 'main', items: [
    { uid: 'row-a', title: 'A', input, active: true },
    { uid: 'row-b', title: 'B', input: 'video:1', active: true },
  ] }] },
});
const history = {
  held: {
    '2029-12-24': { plan_id: 'weekly-1', rows: { 'row-a': 'w-a', 'row-b': 'w-b' } },
    '2029-12-30': { plan_id: writtenPlanId('2029-12-30'), rows: { 'row-a': 'row-a', 'row-b': 'row-b' } },
    '2030-01-06': { plan_id: writtenPlanId('2030-01-06'), rows: { 'row-a': 'row-a', 'row-b': 'row-b' } },
    // Skipped after it was held: the planner never counts it, so neither does the backfill.
    '2030-01-13': { plan_id: writtenPlanId('2030-01-13'), rows: { 'row-a': 'row-a' } },
    // Its list is gone: held with nothing shown, as the planner reads it.
    '2030-01-20': { plan_id: 'missing-plan', rows: { 'row-a': 'row-a' } },
  },
  aliases: {},
};

let harness;
afterEach(() => harness?.cleanup());

/** A held list's file, relative to the agendas root. */
const listRel = (name) => ['series', 'series-a', 'plans', name].join('/');

async function seeded() {
  harness = await stepHarness(step, { withOccurrences: true });
  harness.write('series/series-a/series.yml', yaml.dump(series));
  harness.write('series/series-a/program.yml', yaml.dump(program));
  harness.write('series/series-a/history.yml', yaml.dump(history));
  harness.write(listRel('weekly-1.yml'), yaml.dump(weekly));
  harness.write(listRel(writtenListFile('2029-12-30')), yaml.dump(written('2029-12-30', 'x:2')));
  harness.write(listRel(writtenListFile('2030-01-06')), yaml.dump(written('2030-01-06', 'x:9')));
  harness.write(listRel(writtenListFile('2030-01-13')), yaml.dump(written('2030-01-13', 'x:3')));
  // A series still on weekly plans is left alone.
  harness.write('series/series-b/series.yml', yaml.dump({ schema: 'agenda-series/v1', series_id: 'series-b' }));
  return harness;
}

const get = (date) => harness.occurrences.get({ householdId: HOUSEHOLD, occurrenceId: OccurrenceId.of('series-a', date) });

it('writes one closed, held date file per held date, with what it showed, played and the cursor', async () => {
  await seeded();
  const result = await harness.run();
  expect(result.outcome).toBe('done');
  expect(result.written).toEqual(['series-a/20291224.yml', 'series-a/20291230.yml', 'series-a/20300106.yml', 'series-a/20300120.yml']);

  const first = await get('2029-12-24');
  expect(first.toPlain()).toEqual({
    id: 'series-a/2029-12-24', origin: 'recurring', status: 'held',
    closed: { at: '2029-12-25T11:00:00.000Z', on: '2029-12-25', backfilled: true },
    held: {
      heldAt: '2029-12-25T11:00:00.000Z', heldOn: '2029-12-25', heldLate: false,
      items: [{ itemId: 'row-a', title: 'A', image: '/media/img/a.jpg', value: 'x:1' }, { itemId: 'row-b', title: 'B' }],
      participants: [{ ref: 'user:parent-1', display: { name: 'Parent 1', avatar: null } }],
      played: { 'row-a': { value: 'x:1', cursor: 'x:1' } },
    },
  });
  expect((await get('2029-12-30')).held.played).toEqual({ 'row-a': { value: 'x:2', cursor: 'x:2' }, 'row-b': { value: 'video:1', cursor: 'video:1' } });
  expect((await get('2029-12-30')).held.participants.map((entry) => entry.ref)).toEqual(['user:parent-1']);

  // Moved a day later, and its value was for that date only: the cursor stays on x:2.
  const moved = await get('2030-01-06');
  expect(moved.movedTo.toString()).toBe('2030-01-07');
  expect(moved.closed.at.toISOString()).toBe('2030-01-08T11:00:00.000Z');
  expect(moved.held.played['row-a']).toEqual({ value: 'x:9', cursor: 'x:2' });

  expect((await get('2030-01-13')).isClosed).toBe(false);
  const empty = await get('2030-01-20');
  expect(empty.held.toPlain()).toMatchObject({ items: [], participants: [], played: {} });
  expect(harness.logs.some((line) => line.event === 'agenda.housekeeping.skip' && line.data.reason === 'held_list_unreadable')).toBe(true);
  expect(harness.exists('series-b')).toBe(false);
});

it('a second run writes nothing and changes no file', async () => {
  await seeded();
  await harness.run();
  const before = harness.read('series-a/20291230.yml');
  const again = await harness.run();
  expect(again).toMatchObject({ outcome: 'noop', written: [] });
  expect(harness.read('series-a/20291230.yml')).toBe(before);
});

it('a date file already there is left as it is', async () => {
  await seeded();
  const open = await get('2029-12-30');
  open.markLaunched(new Date('2029-12-31T01:00:00Z'));
  await harness.occurrences.save({ householdId: HOUSEHOLD, occurrence: open, expectedVersion: 0 });
  const before = harness.read('series-a/20291230.yml');
  const result = await harness.run();
  expect(result.written).not.toContain('series-a/20291230.yml');
  expect(harness.read('series-a/20291230.yml')).toBe(before);
  expect(harness.logs.some((line) => line.event === 'agenda.housekeeping.skip' && line.data.reason === 'date_file_exists')).toBe(true);
});

it('fails, writing nothing, when the series files are malformed', async () => {
  await seeded();
  harness.write('series/series-a/history.yml', 'held: [');
  const result = await harness.run();
  expect(result).toMatchObject({ outcome: 'failed', code: 'invalid_document' });
  expect(harness.exists('series-a')).toBe(false);
});
