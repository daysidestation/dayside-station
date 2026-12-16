/**
 * The planner on the series at the route (Phase 10): every series command is
 * applied straight to the series files, a batch included, and shows on the
 * next computed list; a change of meeting day is a series command; the
 * planner's program bodies, their undo and PUT /calendar are refused
 * `planner_series`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createTempDir, deleteDir, readTextFromPath } from '#system/utils/FileIO.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { meetingDayCheck } from '../application/meetingDayCheck.mjs';
import { meetingDayCarry } from '../application/meetingDayCarry.mjs';
import { meetingDayChange } from '../../portable/meetingDay.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { createSeriesRuntime, createSeriesCommands, fakeDirectory, seriesPlain, writeSeriesFile } from '../testing/seriesRuntime.mjs';

const HOUSEHOLD = 'home';
const BASE = '/api/v1/admin/content/agendas';
const ids = { householdId: HOUSEHOLD, seriesId: 'series-a' };
// The meeting day as the program-shaped readers say it (for meetingDayChange).
const series = { calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' } };
const span = { from: '2030-01-01' };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

let home;
let app;
let readOccurrence;
let seriesModel;
let seriesOccurrences;
let lists;
let checks;
let now = new Date('2030-01-03T12:00:00Z');
/** The computed list of `date`, or null when no meeting is on it. */
const planOn = async (date = '2030-01-06') => (await lists.read({ ...ids, date }))?.document ?? null;
const listTitles = async (date = '2030-01-06') => (await planOn(date)).list.sections.flatMap((section) => section.items.map((item) => item.title));
const post = (url, body) => request(app).post(`${BASE}${url}`).send(body);

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-planner-route-'));
  writeSeriesFile(home, seriesPlain({
    sections: [{ id: 'main', title: 'Main', items: ['item-a', 'item-b'] }],
    items: [
      { id: 'item-a', title: 'Item A', target: 'app:item-a', action: 'Open', availability: { span } },
      { id: 'item-b', title: 'Item B', target: 'video:1', action: 'Play', availability: { span } },
    ],
    standing: ['user:parent-1'],
  }));
  const clock = () => now;
  const runtime = createSeriesRuntime({ dir: home, clock, directory: fakeDirectory(['user:parent-1', 'user:child-1']) });
  ({ seriesModel, lists } = runtime);
  const occurrences = runtime.occurrences;
  const { apply, undo, journal } = createSeriesCommands({ dir: home, runtime, clock });
  checks = 0;
  seriesOccurrences = occurrences;
  readOccurrence = (date) => occurrences.get({ householdId: HOUSEHOLD, occurrenceId: OccurrenceId.of('series-a', date) });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const roles = req.headers['x-test-roles'];
    if (roles !== 'none') req.user = { sub: 'parent-1', roles: roles ? roles.split(',') : ['parent'] };
    next();
  });
  app.use(BASE, createAdminAgendasRouter({
    householdId: HOUSEHOLD, planning: {}, program: runtime.service, logger: quiet,
    seriesCommands: {
      apply, undo,
      knowsOp: async (opId) => (await journal.find(opId)).length > 0,
      checkRecurrence: (list, scope, options) => { checks += 1; return meetingDayCheck({ series: seriesModel, occurrences, clock })(list, scope, options); },
      carryMeetingDay: meetingDayCarry({ series: seriesModel, occurrences, clock }),
      inverseOf: (opId) => journal.inverseOf(opId),
    },
  }));
});
afterEach(() => { deleteDir(home); now = new Date('2030-01-03T12:00:00Z'); });

const command = (aggregate, type, extra = {}) => ({ aggregate, type, ...extra });

describe('the planner on the series, at the route', () => {
  it('a batch of structure and date commands is one op and reaches the TV list at once', async () => {
    const answer = await post('/series-a/commands', {
      op_id: 'op-1',
      commands: [
        command('series', 'changeItem', { itemId: 'item-a', change: { title: 'First thing' } }),
        command('series', 'addItem', { item: { title: 'Story', target: 'book:1', action: 'Play', availability: { span: { from: '2030-01-06' } } }, placement: { section: 'main' } }),
        command('series-a/2030-01-06', 'hide', { itemId: 'item-b' }),
      ],
    });
    expect(answer.status).toBe(200);
    expect(answer.body.results[1]).toEqual({ itemId: 'story' });
    expect(await listTitles()).toEqual(['First thing', 'Story']);
    const undo = await post('/series-a/commands/op-1/undo', {});
    expect(undo.status).toBe(200);
    expect(await listTitles()).toEqual(['Item A', 'Item B']);
  });

  it('sections and standing people are series commands too', async () => {
    const answer = await post('/series-a/commands', {
      op_id: 'op-2',
      commands: [
        command('series', 'addSection', { section: { title: 'Closing' } }),
        command('series', 'moveItem', { itemId: 'item-b', placement: { section: 'closing' } }),
        command('series', 'addStanding', { ref: 'user:child-1' }),
      ],
    });
    expect(answer.status).toBe(200);
    const stored = await seriesModel.get(ids);
    expect(stored.sections.map((section) => section.id)).toEqual(['main', 'closing']);
    expect(stored.standing).toEqual(['user:parent-1', 'user:child-1']);
    const plan = await planOn('2030-01-06');
    expect(plan.list.sections.map((section) => section.items.map((item) => item.title))).toEqual([['Item A'], ['Item B']]);
  });

  it('the planner\'s program bodies, their undo and the old meeting-day route answer 409 planner_series', async () => {
    const body = await post('/series-a/commands', { commands: [{ op_id: 'p-1', type: 'set-cell', row: 'a', date: '2030-01-13', value: { input: 'x:1' } }] });
    expect(body.status).toBe(409);
    expect(body.body.code).toBe('planner_series');
    const undo = await post('/series-a/commands/p-0/undo', { op_id: 'p-0:undo' });
    expect(undo.status).toBe(409);
    expect(undo.body.code).toBe('planner_series');
    const day = await request(app).put(`${BASE}/series-a/calendar`).set('If-Match', '"x"').send({ meeting_day: 'monday' });
    expect(day.status).toBe(409);
    expect(day.body.code).toBe('planner_series');
  });

  it('a new meeting day is a series command: refused while a meeting is still to come on the old day before the moving ones, then taken', async () => {
    const early = await post('/series-a/commands', { op_id: 'd-1', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-15' })] });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: 'meeting_day_not_yet', errors: [{ field: 'since' }] });
    const taken = await post('/series-a/commands', { op_id: 'd-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'saturday' }, since: '2030-01-05' })] });
    expect(taken.status).toBe(200);
    expect(await listTitles('2030-01-05')).toEqual(['Item A', 'Item B']);
    // The old day has no meeting any more: no list is computed for it.
    expect(await planOn('2030-01-06')).toBeNull();
    expect(await listTitles('2030-01-12')).toEqual(['Item A', 'Item B']);
  });

  it('a new meeting day carries the later dates\' picks, notes, skips, presence and one-date item dates with it; undo puts them back', async () => {
    const facts = await post('/series-a/commands', {
      op_id: 'f-1',
      commands: [
        command('series-a/2030-01-13', 'changeItem', { itemId: 'item-b', change: { selection: { value: 'video:7', mode: 'once' } } }),
        command('series-a/2030-01-13', 'setPresence', { ref: 'user:parent-1', state: 'away' }),
        command('series-a/2030-01-20', 'setNote', { value: 'Bring snacks' }),
        command('series-a/2030-01-27', 'skip'),
        command('series', 'changeItem', { itemId: 'item-a', change: { availability: { span: { from: '2030-01-01' }, off: ['2030-01-20'] } } }),
      ],
    });
    expect(facts.status).toBe(200);
    const filesBefore = readdirSync(path.join(home, 'agendas', 'series-a')).sort();
    const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    expect(change).toMatchObject({ from: '2030-01-06', first: '2030-01-05', shift: -1 });
    const moved = await post('/series-a/commands', { op_id: 'f-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'saturday' }, since: change.first })] });
    expect(moved.status).toBe(200);
    const on = async (date) => (await readOccurrence(date)).toPlain();
    expect((await on('2030-01-12')).itemChanges).toEqual({ 'item-b': { selection: { value: 'video:7', mode: 'once' } } });
    expect((await on('2030-01-12')).presence).toEqual({ away: ['user:parent-1'] });
    expect((await on('2030-01-19')).note).toBe('Bring snacks');
    expect((await on('2030-01-26')).status).toBe('skipped');
    for (const date of ['2030-01-13', '2030-01-20']) {
      const old = await on(date);
      expect(old).toMatchObject({ status: 'skipped' });
      expect(old.itemChanges ?? old.note ?? old.presence ?? null).toBe(null);
    }
    expect((await seriesModel.get(ids)).toPlain().items.find((item) => item.id === 'item-a').availability.off).toEqual(['2030-01-19']);
    expect(await listTitles('2030-01-12')).toEqual(['Item A', 'Item B']);
    const undo = await post('/series-a/commands/f-2/undo', {});
    expect(undo.status).toBe(200);
    expect((await on('2030-01-13')).itemChanges).toEqual({ 'item-b': { selection: { value: 'video:7', mode: 'once' } } });
    expect((await on('2030-01-13')).status).toBe('planned');
    expect((await on('2030-01-20')).note).toBe('Bring snacks');
    expect((await on('2030-01-12')).itemChanges ?? null).toBe(null);
    // No planned date file is left on the new day.
    expect(readdirSync(path.join(home, 'agendas', 'series-a')).sort()).toEqual(filesBefore);
    expect((await seriesModel.get(ids)).toPlain().items.find((item) => item.id === 'item-a').availability.off).toEqual(['2030-01-20']);
  });

  it('an unskip, or an undo, that would put a meeting back on the old day before the new one starts is refused', async () => {
    expect((await post('/series-a/commands', { op_id: 's-1', commands: [command('series-a/2030-01-06', 'skip')] })).status).toBe(200);
    const change = meetingDayChange({ now, calendar: series.calendar, occurrences: { '2030-01-06': { skipped: true } }, meetingDay: 'tuesday' });
    const moved = await post('/series-a/commands', { op_id: 's-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-08' })] });
    expect(change.first).toBe('2030-01-08');
    expect(moved.status).toBe(200);
    const unskip = await post('/series-a/commands', { op_id: 's-3', commands: [command('series-a/2030-01-06', 'unskip')] });
    expect(unskip.status).toBe(409);
    expect(unskip.body).toMatchObject({ code: 'meeting_day_not_yet' });
    const undo = await post('/series-a/commands/s-1/undo', {});
    expect(undo.status).toBe(409);
    expect(undo.body.code).toBe('meeting_day_not_yet');
  });

  const dateFiles = () => (existsSync(path.join(home, 'agendas', 'series-a')) ? readdirSync(path.join(home, 'agendas', 'series-a')) : []).filter((name) => name.endsWith('.yml')).sort();
  const plainOn = async (date) => (await readOccurrence(date)).toPlain();
  const dayTo = (opId, day, since) => post('/series-a/commands', { op_id: opId, commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day }, since })] });

  it('a later meeting moved off its day moves with the new day, and the undo puts it back', async () => {
    expect((await post('/series-a/commands', { op_id: 'm-1', commands: [command('series-a/2030-01-20', 'move', { to: '2030-01-21' }), command('series-a/2030-01-20', 'setNote', { value: 'Monday' })] })).status).toBe(200);
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    const moved = await dayTo('m-2', 'saturday', first);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await plainOn('2030-01-19')).toMatchObject({ movedTo: '2030-01-21', note: 'Monday', status: 'planned' });
    const undo = await post('/series-a/commands/m-2/undo', {});
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(await plainOn('2030-01-20')).toMatchObject({ movedTo: '2030-01-21', note: 'Monday', status: 'planned' });
  });

  it('a meeting moved onto the new day: the change and its undo both go through, and the undo leaves no date files behind', async () => {
    expect((await post('/series-a/commands', { op_id: 'n-1', commands: [command('series-a/2030-01-20', 'move', { to: '2030-01-19' })] })).status).toBe(200);
    const files = dateFiles();
    const before = await plainOn('2030-01-20');
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    expect((await dayTo('n-2', 'saturday', first)).status).toBe(200);
    expect((await plainOn('2030-01-19')).movedTo).toBeUndefined();
    const undo = await post('/series-a/commands/n-2/undo', {});
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(await plainOn('2030-01-20')).toEqual(before);
    expect(dateFiles()).toEqual(files);
  });

  it('a bonus on a new date is a conflict: the change is refused and the bonus untouched', async () => {
    expect((await post('/series-a/commands', { op_id: 'b-1', commands: [command('series', 'addBonus', { date: '2030-01-19' }), command('series-a/2030-01-20', 'setNote', { value: 'Sunday plans' })] })).status).toBe(200);
    const files = dateFiles();
    const bonus = readTextFromPath(path.join(home, 'agendas', 'series-a', files.find((name) => name.startsWith('20300119'))));
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    const refused = await dayTo('b-2', 'saturday', first);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('date_conflict');
    expect(dateFiles()).toEqual(files);
    expect(readTextFromPath(path.join(home, 'agendas', 'series-a', files.find((name) => name.startsWith('20300119'))))).toBe(bonus);
  });

  it('the day changed and changed back: the facts return to the old day, the skips the first change left are free', async () => {
    expect((await post('/series-a/commands', { op_id: 'w-1', commands: [command('series-a/2030-01-13', 'setNote', { value: 'Week two' }), command('series-a/2030-01-27', 'skip')] })).status).toBe(200);
    const there = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'wednesday' });
    expect((await dayTo('w-2', 'wednesday', there.first)).status).toBe(200);
    expect((await plainOn('2030-01-16')).note).toBe('Week two');
    const back = meetingDayChange({ now, calendar: { ...series.calendar, meeting_day: 'wednesday' }, meetingDay: 'sunday' });
    const returned = await dayTo('w-3', 'sunday', back.first);
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect(await plainOn('2030-01-13')).toMatchObject({ note: 'Week two', status: 'planned' });
    expect((await plainOn('2030-01-20')).status).toBe('planned');
    expect((await plainOn('2030-01-27')).status).toBe('skipped');
    // The first date of the day changed back is a meeting again, like the later ones.
    expect((await plainOn('2030-01-06')).status).toBe('planned');
    expect(await listTitles('2030-01-06')).toEqual(['Item A', 'Item B']);
  });

  it('either way round, `since` is the first new-day date meetingDayChange gives: a later day carries the next meeting forward', async () => {
    expect((await post('/series-a/commands', { op_id: 't-1', commands: [command('series-a/2030-01-06', 'setNote', { value: 'First' })] })).status).toBe(200);
    const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'tuesday' });
    expect(change).toMatchObject({ from: '2030-01-06', first: '2030-01-08', shift: 2 });
    const moved = await dayTo('t-2', 'tuesday', change.first);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await plainOn('2030-01-08')).toMatchObject({ note: 'First', status: 'planned' });
    expect(await plainOn('2030-01-06')).toMatchObject({ status: 'skipped' });
    expect((await plainOn('2030-01-06')).note).toBeUndefined();
    expect(await listTitles('2030-01-08')).toEqual(['Item A', 'Item B']);
  });

  it('a retried meeting-day op replays without being checked again', async () => {
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    expect((await dayTo('r-1', 'saturday', first)).status).toBe(200);
    const seen = checks;
    const again = await dayTo('r-1', 'saturday', first);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(checks).toBe(seen);
  });

  it('a meeting tonight on the old day is not carried away: refused meeting_tonight, launched or not', async () => {
    now = new Date('2030-01-06T18:00:00Z');
    const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'tuesday' });
    const refused = await dayTo('k-1', 'tuesday', change.first);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('meeting_tonight');
    const tonight = await readOccurrence('2030-01-06');
    tonight.markLaunched(new Date('2030-01-06T18:30:00Z'));
    await seriesOccurrences.save({ householdId: HOUSEHOLD, occurrence: tonight, expectedVersion: tonight.version });
    const launched = await dayTo('k-2', 'tuesday', change.first);
    expect(launched.status).toBe(409);
    expect(launched.body.code).toBe('meeting_tonight');
    expect((await plainOn('2030-01-06')).status).toBe('planned');
  });

  it('a later day\'s change is undone, with or without picks planned on the moving dates', async () => {
    for (const picks of [false, true]) {
        const op = picks ? 'u-p' : 'u-n';
      if (picks) {
        expect((await post('/series-a/commands', { op_id: `${op}-0`, commands: [command('series-a/2030-01-06', 'changeItem', { itemId: 'item-b', change: { selection: { value: 'video:7', mode: 'once' } } })] })).status).toBe(200);
      }
      const files = dateFiles();
      const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'tuesday' });
      expect((await dayTo(op, 'tuesday', change.first)).status).toBe(200);
      const undo = await post(`/series-a/commands/${op}/undo`, {});
      expect(undo.status, JSON.stringify(undo.body)).toBe(200);
      expect((await plainOn('2030-01-06')).status).toBe('planned');
      if (picks) expect((await plainOn('2030-01-06')).itemChanges).toEqual({ 'item-b': { selection: { value: 'video:7', mode: 'once' } } });
      expect(dateFiles()).toEqual(files);
      expect((await seriesModel.get(ids)).toPlain().recurrence.rules).toHaveLength(1);
    }
  });

  it('a posted restoreRecurrence is refused: it is only ever an undo\'s inverse', async () => {
    expect((await dayTo('x-1', 'tuesday', '2030-01-08')).status).toBe(200);
    const before = (await seriesModel.get(ids)).toPlain().recurrence;
    const friday = { ...before, rules: [before.rules[0], { frequency: 'weekly', day: 'friday', since: '2030-02-01' }] };
    const refused = await post('/series-a/commands', { op_id: 'x-2', commands: [command('series', 'restoreRecurrence', { recurrence: friday })] });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('restore_recurrence_is_undo');
    expect((await seriesModel.get(ids)).toPlain().recurrence).toEqual(before);
  });

  it('a no-op restoreRecurrence posted beside an unskip does not let the old day back in', async () => {
    expect((await post('/series-a/commands', { op_id: 'y-1', commands: [command('series-a/2030-01-06', 'skip')] })).status).toBe(200);
    expect((await dayTo('y-2', 'tuesday', '2030-01-15')).status).toBe(200);
    const recurrence = (await seriesModel.get(ids)).toPlain().recurrence;
    const sneak = await post('/series-a/commands', { op_id: 'y-3', commands: [command('series', 'restoreRecurrence', { recurrence }), command('series-a/2030-01-13', 'unskip')] });
    expect(sneak.status).toBe(409);
    expect((await plainOn('2030-01-13')).status).toBe('skipped');
    // Nor does the check alone exempt an unskip because a restoreRecurrence sits in the list.
    const check = meetingDayCheck({ series: seriesModel, occurrences: seriesOccurrences, clock: () => now });
    await expect(check([command('series', 'restoreRecurrence', { recurrence }), command('series-a/2030-01-13', 'unskip')], ids)).rejects.toMatchObject({ code: 'meeting_day_not_yet' });
    // Only the undo route grants it.
    await expect(check([command('series', 'restoreRecurrence', { recurrence }), command('series-a/2030-01-13', 'unskip')], ids, { undo: true })).resolves.toBeUndefined();
  });

  it('an unskip posted with a change of meeting day is refused', async () => {
    expect((await post('/series-a/commands', { op_id: 'z-1', commands: [command('series-a/2030-01-06', 'skip')] })).status).toBe(200);
    const both = await post('/series-a/commands', { op_id: 'z-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-08' }), command('series-a/2030-01-06', 'unskip')] });
    expect(both.status).toBe(409);
    expect(both.body.code).toBe('meeting_day_not_yet');
    expect((await plainOn('2030-01-06')).status).toBe('skipped');
    expect((await seriesModel.get(ids)).toPlain().recurrence.rules).toHaveLength(1);
  });
});

