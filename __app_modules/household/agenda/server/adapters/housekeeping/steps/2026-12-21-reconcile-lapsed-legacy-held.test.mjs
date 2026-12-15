import { afterEach, expect, it } from 'vitest';
import yaml from 'js-yaml';
import step from './2026-12-21-reconcile-lapsed-legacy-held.mjs';
import again from './2026-12-23-reconcile-lapsed-legacy-held-again.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';
import { OccurrenceId } from '../../../domain/ids.mjs';
import { LocalDate } from '../../../domain/value-objects/LocalDate.mjs';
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
    'row-a': { title: 'A', item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, span: { from: '2029-12-01', until: null } },
    'row-b': { title: 'B', item: { input: 'video:1' }, rule: { kind: 'repeat' }, span: { from: '2029-12-01', until: null } },
  },
  occurrences: {},
};
const written = (date, input) => ({
  schema: 'agenda-plan/v2', plan_id: writtenPlanId(date), series_id: 'series-a', household_id: HOUSEHOLD, meeting_on: date, revision: 1, status: 'held',
  participants: [{ id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' }, display: { name: 'Parent 1', avatar: null } }],
  list: { sections: [{ uid: 'main', items: [
    { uid: 'row-a', title: 'A', input, active: true },
    { uid: 'row-b', title: 'B', input: 'video:1', active: true },
  ] }] },
});
// Four dates the legacy history holds; only plain rows played on the last three.
const DATES = { held: '2029-12-30', lapsed: '2030-01-06', missing: '2030-01-13', open: '2030-01-20' };
const history = {
  held: Object.fromEntries(Object.values(DATES).map((date) => [date, { plan_id: writtenPlanId(date), rows: { 'row-a': 'row-a', 'row-b': 'row-b' } }])),
  aliases: {},
};
const INPUT = { [DATES.held]: 'x:1', [DATES.lapsed]: 'x:2', [DATES.missing]: 'x:3', [DATES.open]: 'x:1' };

let harness;
afterEach(() => harness?.cleanup());

const id = (date) => OccurrenceId.of('series-a', date);
const get = (date) => harness.occurrences.get({ householdId: HOUSEHOLD, occurrenceId: id(date) });
const file = (date) => `series-a/${id(date).fileStem()}.yml`;
const closedAt = new Date('2030-01-07T11:00:00Z');

async function seeded(under = step) {
  harness = await stepHarness(under, { withOccurrences: true });
  harness.write('series/series-a/series.yml', yaml.dump(series));
  harness.write('series/series-a/program.yml', yaml.dump(program));
  harness.write('series/series-a/history.yml', yaml.dump(history));
  for (const date of Object.values(DATES)) {
    harness.write(['series', 'series-a', 'plans', writtenListFile(date)].join('/'), yaml.dump(written(date, INPUT[date])));
  }
  const save = (occurrence) => harness.occurrences.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: occurrence.version });
  // Held in both: a launch was recorded that night.
  const held = await get(DATES.held);
  held.markLaunched(new Date('2029-12-31T02:00:00Z'));
  await save(held);
  // Lapsed in the date files although the legacy history holds it (only plain rows played).
  const lapsed = await get(DATES.lapsed);
  lapsed.close('lapsed', { at: closedAt, on: LocalDate.parse('2030-01-07') });
  await save(lapsed);
  // Still open in the date files: the closing job decides it, not this step.
  const open = await get(DATES.open);
  open.markLaunched(new Date('2030-01-21T02:00:00Z'));
  await save(open);
  return harness;
}

it('writes a lapsed or missing date that the legacy history holds as held, marked reconciled, archiving the lapsed file first', async () => {
  await seeded();
  const lapsedBefore = harness.read(file(DATES.lapsed));
  const heldBefore = harness.read(file(DATES.held));
  const openBefore = harness.read(file(DATES.open));

  const result = await harness.run();
  expect(result.outcome).toBe('done');
  expect(result.rewritten).toEqual([file(DATES.lapsed)]);
  expect(result.written).toEqual([file(DATES.missing)]);

  // The lapsed file is archived byte for byte before it was rewritten.
  expect(harness.read(`_archive/${step.id}/${file(DATES.lapsed)}`)).toBe(lapsedBefore);

  const corrected = await get(DATES.lapsed);
  expect(corrected.status).toBe('held');
  // It keeps the instant it actually closed at.
  expect(corrected.toPlain().closed).toEqual({ at: closedAt.toISOString(), on: '2030-01-07', reconciled: true });
  // Played and the cursor are worked forward over every held date, as the backfill does.
  expect(corrected.held.played).toEqual({ 'row-a': { value: 'x:2', cursor: 'x:2' }, 'row-b': { value: 'video:1', cursor: 'video:1' } });
  expect(corrected.held.participants.map((entry) => entry.ref)).toEqual(['user:parent-1']);

  const created = await get(DATES.missing);
  expect(created.status).toBe('held');
  expect(created.toPlain().closed.reconciled).toBe(true);
  expect(created.held.played['row-a']).toEqual({ value: 'x:3', cursor: 'x:3' });

  // A held date and an open one are left exactly as they were.
  expect(harness.read(file(DATES.held))).toBe(heldBefore);
  expect(harness.read(file(DATES.open))).toBe(openBefore);
  expect(harness.logs.some((line) => line.event === 'agenda.housekeeping.skip' && line.data.reason === 'date_open' && line.data.date === DATES.open)).toBe(true);
});

it('a second run writes nothing and changes no file', async () => {
  await seeded();
  await harness.run();
  const before = Object.values(DATES).map((date) => harness.read(file(date)));
  // A fresh runner (no ledger skip), as a re-run after a crash or a second step id would be.
  const rerun = await harness.run();
  expect(rerun).toMatchObject({ outcome: 'noop', written: [], rewritten: [] });
  expect(Object.values(DATES).map((date) => harness.read(file(date)))).toEqual(before);
});

it('fails, writing nothing, when the history is malformed', async () => {
  await seeded();
  const lapsedBefore = harness.read(file(DATES.lapsed));
  harness.write('series/series-a/history.yml', 'held: [');
  const result = await harness.run();
  expect(result).toMatchObject({ outcome: 'failed', code: 'invalid_document' });
  expect(harness.read(file(DATES.lapsed))).toBe(lapsedBefore);
  expect(harness.exists(file(DATES.missing))).toBe(false);
});

it('a date skipped in the program is not reconciled, even when its file lapsed', async () => {
  await seeded();
  harness.write('series/series-a/program.yml', yaml.dump({ ...program, occurrences: { [DATES.lapsed]: { skipped: true } } }));
  const before = harness.read(file(DATES.lapsed));
  const result = await harness.run();
  expect(result.rewritten).toEqual([]);
  expect(harness.read(file(DATES.lapsed))).toBe(before);
});

it('the step once more, before the held read switch, is a new step id over the same code', async () => {
  expect(again.id).not.toBe(step.id);
  await seeded(again);
  const lapsedBefore = harness.read(file(DATES.lapsed));
  const result = await harness.run();
  expect(result).toMatchObject({ outcome: 'done', rewritten: [file(DATES.lapsed)], written: [file(DATES.missing)] });
  expect(harness.read(`_archive/${again.id}/${file(DATES.lapsed)}`)).toBe(lapsedBefore);
  expect((await get(DATES.lapsed)).toPlain().closed.reconciled).toBe(true);
  expect(await harness.run()).toMatchObject({ outcome: 'noop', written: [], rewritten: [] });
});
