import { describe, expect, it } from 'vitest';
import { CloseDueOccurrences } from './CloseDueOccurrences.mjs';
import { MarkOccurrenceLaunched } from './MarkOccurrenceLaunched.mjs';
import { SeriesSerialization } from '../SeriesSerialization.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { HOLD_DEFER_MAX_MS, HOLD_LATE_AFTER_MS } from '../../domain/agendaPolicy.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';
import {
  fixedContents, fixedSchedule, givenPresentation, knownPeople, launchActivity, memoryOccurrences, recordingLogger,
} from '../../testing/occurrenceFakes.mjs';

const HOUSEHOLD = 'home';
const SERIES = 'series-a';
const ids = { householdId: HOUSEHOLD, seriesId: SERIES };
const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];
// UTC keeps the arithmetic plain: 2030-01-06 closes at 2030-01-07T03:00Z.
const recurrence = { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY, since: '2030-01-06' }] };
const id = (date) => OccurrenceId.of(SERIES, date);
const CLOSES = new Date('2030-01-07T03:00:00Z');
const after = (ms) => new Date(CLOSES.getTime() + ms);

function contentsFor(date, { value = 'song:2', once = false } = {}) {
  return {
    [id(date).toString()]: {
      items: [
        { itemId: 'item-a', title: 'Item A', image: '/media/img/item-a.jpg', value, once },
        { itemId: 'item-b', title: 'Item B' },
      ],
      participants: [
        { ref: 'user:parent-1', display: { name: 'Parent 1 (as listed)', avatar: null } },
        { ref: 'guest:guest-1', display: { name: 'Guest 1 (as listed)', avatar: null } },
      ],
    },
  };
}

function rig({ now = after(60 * 1000), facts = {}, contents = contentsFor('2030-01-06'), heldThrough = null } = {}) {
  const clock = { now };
  const occurrences = memoryOccurrences();
  const activity = launchActivity();
  const logger = recordingLogger();
  const published = [];
  const serialization = new SeriesSerialization();
  const deps = {
    schedule: fixedSchedule({ recurrence, facts, heldThrough }),
    occurrences,
    launchActivity: activity,
    contents: fixedContents(contents),
    presentation: givenPresentation,
    directory: knownPeople(['user:parent-1']),
    clock: () => clock.now,
    events: { publish: (event) => { published.push(event); } },
    logger,
    serialization,
  };
  const close = new CloseDueOccurrences(deps);
  const mark = new MarkOccurrenceLaunched({ occurrences, clock: () => clock.now, logger, serialization });
  return { clock, occurrences, activity, logger, published, close, mark, deps };
}

describe('CloseDueOccurrences', () => {
  it('a date with no launch closes lapsed, freezes nothing and publishes nothing', async () => {
    const { close, occurrences, published, logger } = rig();
    const result = await close.execute(ids);
    expect(result.closed).toEqual([{ occurrenceId: 'series-a/2030-01-06', outcome: 'lapsed', heldLate: false }]);
    const stored = await occurrences.get({ occurrenceId: id('2030-01-06') });
    expect(stored).toMatchObject({ status: 'lapsed', held: null });
    expect(published).toEqual([]);
    expect(logger.events('agenda.occurrence.closed')[0].data).toMatchObject({ seriesId: SERIES, occurrenceId: 'series-a/2030-01-06', outcome: 'lapsed' });
  });

  it('a launched date holds what it showed: display, people and played with the cursor', async () => {
    const { close, mark, occurrences, published } = rig();
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    await close.execute(ids);
    const held = (await occurrences.get({ occurrenceId: id('2030-01-06') })).held.toPlain();
    expect(held).toMatchObject({
      heldAt: '2030-01-07T03:01:00.000Z',
      heldOn: '2030-01-07',
      heldLate: false,
      items: [{ itemId: 'item-a', title: 'Item A', image: '/media/img/item-a.jpg', value: 'song:2' }, { itemId: 'item-b', title: 'Item B' }],
      // The directory's display wins; someone it no longer knows keeps the name the date showed.
      participants: [
        { ref: 'user:parent-1', display: { name: 'Name of user:parent-1', avatar: null } },
        { ref: 'guest:guest-1', display: { name: 'Guest 1 (as listed)', avatar: null } },
      ],
      played: { 'item-a': { value: 'song:2', cursor: 'song:2' } },
    });
    expect(published).toEqual([expect.objectContaining({ type: 'OccurrenceHeld', occurrenceId: 'series-a/2030-01-06' })]);
  });

  it('an opened-but-never-launched menu does not hold', async () => {
    // Reading the menu goes nowhere near the occurrence; only a ready launch marks it.
    const { close, occurrences } = rig();
    await close.execute(ids);
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).status).toBe('lapsed');
  });

  it('close defers while a launch is started, then closes after HOLD_DEFER_MAX', async () => {
    const { close, mark, activity, clock, occurrences, logger } = rig();
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    activity.started.add('series-a/2030-01-06');
    const first = await close.execute(ids);
    expect(first.closed).toEqual([]);
    expect(first.deferred).toEqual(['series-a/2030-01-06']);
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).isClosed).toBe(false);
    expect(logger.events('agenda.occurrence.close_deferred')).toHaveLength(1);
    clock.now = after(HOLD_DEFER_MAX_MS + 1);
    const second = await close.execute(ids);
    expect(second.closed.map((entry) => entry.outcome)).toEqual(['held']);
    expect(logger.events('agenda.occurrence.close_defer_expired')).toHaveLength(1);
  });

  it('a launch before a redeploy still holds the date', async () => {
    const first = rig();
    await first.mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    // The redeploy empties the launch store; the occurrence keeps launchedAt.
    first.activity.started.clear();
    const after = new CloseDueOccurrences({ ...first.deps, launchActivity: launchActivity() });
    const result = await after.execute(ids);
    expect(result.closed.map((entry) => entry.outcome)).toEqual(['held']);
  });

  it('a late close is marked heldLate', async () => {
    const { close, mark, clock, occurrences } = rig();
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    clock.now = after(HOLD_LATE_AFTER_MS + 60 * 1000);
    const result = await close.execute(ids);
    expect(result.closed).toEqual([{ occurrenceId: 'series-a/2030-01-06', outcome: 'held', heldLate: true }]);
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).held.heldLate).toBe(true);
  });

  it('catch-up on boot lapses a past date with no record, from the last closed date on', async () => {
    const { close, occurrences, clock } = rig();
    const before = Occurrence.planned(id('2030-01-06'));
    before.close('lapsed', { at: CLOSES, on: LocalDate.parse('2030-01-07') });
    occurrences.put(before);
    // Down for three weeks: the 13th, 20th and 27th have passed with no record.
    clock.now = new Date('2030-01-28T12:00:00Z');
    const result = await close.execute(ids);
    expect(result.closed.map((entry) => [entry.occurrenceId, entry.outcome])).toEqual([
      ['series-a/2030-01-13', 'lapsed'], ['series-a/2030-01-20', 'lapsed'], ['series-a/2030-01-27', 'lapsed'],
    ]);
    // Idempotent: a second pass finds nothing due.
    expect((await close.execute(ids)).closed).toEqual([]);
  });

  it('a skipped date closes skipped; a moved one closes from where it moved', async () => {
    const { close, clock, occurrences } = rig({ facts: { '2030-01-06': { skipped: true }, '2030-01-13': { movedTo: '2030-01-15' } } });
    clock.now = new Date('2030-01-15T12:00:00Z');
    const first = await close.execute(ids);
    expect(first.closed.map((entry) => [entry.occurrenceId, entry.outcome])).toEqual([['series-a/2030-01-06', 'skipped']]);
    expect(first.nextClosesAt.toISOString()).toBe('2030-01-16T03:00:00.000Z');
    clock.now = new Date('2030-01-16T03:00:00Z');
    const second = await close.execute(ids);
    expect(second.closed.map((entry) => [entry.occurrenceId, entry.outcome])).toEqual([['series-a/2030-01-13', 'lapsed']]);
    expect((await occurrences.get({ occurrenceId: id('2030-01-13') })).movedTo.toString()).toBe('2030-01-15');
  });

  it('waits while what a launched date showed cannot be told yet, and holds later dates back', async () => {
    const { close, mark, clock, deps, logger } = rig({ contents: {} });
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    clock.now = new Date('2030-01-14T12:00:00Z');
    const result = await close.execute(ids);
    expect(result.closed).toEqual([]);
    expect(result.waiting).toEqual(['series-a/2030-01-06']);
    expect(logger.events('agenda.occurrence.close_waiting')).toHaveLength(1);
    deps.contents.byId['series-a/2030-01-06'] = contentsFor('2030-01-06')['series-a/2030-01-06'];
    expect((await close.execute(ids)).closed.map((entry) => entry.outcome)).toEqual(['held', 'lapsed']);
  });

  it('catch-up never lapses a date the old held history holds: with no date files it starts after the last one', async () => {
    // The backfill has not written anything yet; the old history holds the 6th and the 13th.
    const { close, clock, occurrences } = rig({ heldThrough: '2030-01-13' });
    clock.now = new Date('2030-01-28T12:00:00Z');
    const result = await close.execute(ids);
    expect(result.closed.map((entry) => [entry.occurrenceId, entry.outcome])).toEqual([
      ['series-a/2030-01-20', 'lapsed'], ['series-a/2030-01-27', 'lapsed'],
    ]);
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).isClosed).toBe(false);
    expect((await occurrences.get({ occurrenceId: id('2030-01-13') })).isClosed).toBe(false);
  });

  it('a date the old history holds past the last date file is not lapsed; a launched one still closes held', async () => {
    const { close, mark, clock, occurrences } = rig({ heldThrough: '2030-01-20', contents: contentsFor('2030-01-20') });
    const before = Occurrence.planned(id('2030-01-06'));
    before.close('lapsed', { at: CLOSES, on: LocalDate.parse('2030-01-07') });
    occurrences.put(before);
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-20'), at: new Date('2030-01-21T01:00:00Z') });
    clock.now = new Date('2030-01-28T12:00:00Z');
    const result = await close.execute(ids);
    expect(result.closed.map((entry) => [entry.occurrenceId, entry.outcome])).toEqual([
      ['series-a/2030-01-20', 'held'], ['series-a/2030-01-27', 'lapsed'],
    ]);
    expect((await occurrences.get({ occurrenceId: id('2030-01-13') })).isClosed).toBe(false);
  });

  it('a close waiting on its contents logs at info, then warns once when it has waited an hour', async () => {
    const { close, mark, clock, logger } = rig({ contents: {} });
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    clock.now = after(10 * 60 * 1000);
    await close.execute(ids);
    clock.now = after(61 * 60 * 1000);
    await close.execute(ids);
    clock.now = after(90 * 60 * 1000);
    await close.execute(ids);
    expect(logger.events('agenda.occurrence.close_waiting').map((line) => line.level)).toEqual(['info', 'warn', 'info']);
  });

  it('a once value leaves the cursor where the last held date put it', async () => {
    const contents = { ...contentsFor('2030-01-06'), ...contentsFor('2030-01-13', { value: 'song:9', once: true }) };
    const { close, mark, clock, occurrences } = rig({ contents });
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') });
    await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-13'), at: new Date('2030-01-14T01:00:00Z') });
    clock.now = new Date('2030-01-14T12:00:00Z');
    await close.execute(ids);
    expect((await occurrences.get({ occurrenceId: id('2030-01-13') })).held.played).toEqual({ 'item-a': { value: 'song:9', cursor: 'song:2' } });
  });

  it('a stale expectedVersion is refused', async () => {
    const { occurrences } = rig();
    const read = await occurrences.get({ occurrenceId: id('2030-01-06') });
    const other = await occurrences.get({ occurrenceId: id('2030-01-06') });
    other.markLaunched(new Date('2030-01-07T01:00:00Z'));
    await occurrences.save({ householdId: HOUSEHOLD, occurrence: other, expectedVersion: other.version });
    read.skip();
    await expect(occurrences.save({ householdId: HOUSEHOLD, occurrence: read, expectedVersion: read.version })).rejects.toMatchObject({ code: 'stale_version' });
  });

  it("a rollover save and an admin edit racing: the edit's stale save is refused", async () => {
    const { close, occurrences } = rig();
    // The admin opened the date before rollover…
    const edit = await occurrences.get({ occurrenceId: id('2030-01-06') });
    // …the job closes it…
    await close.execute(ids);
    // …and the edit's save, made from what it read, is refused: the past stays closed.
    edit.skip();
    await expect(occurrences.save({ householdId: HOUSEHOLD, occurrence: edit, expectedVersion: edit.version })).rejects.toMatchObject({ code: 'stale_version' });
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).status).toBe('lapsed');
  });

  it('a series with no schedule, or not active, closes nothing', async () => {
    const { deps } = rig();
    const none = new CloseDueOccurrences({ ...deps, schedule: { read: async () => null } });
    expect(await none.execute(ids)).toEqual({ closed: [], deferred: [], waiting: [], nextClosesAt: null });
    const archived = new CloseDueOccurrences({ ...deps, schedule: fixedSchedule({ recurrence, active: false }) });
    expect((await archived.execute(ids)).closed).toEqual([]);
  });
});

describe('MarkOccurrenceLaunched', () => {
  it('records the first launch once', async () => {
    const { mark, occurrences } = rig();
    expect(await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') })).toEqual({ marked: true });
    expect(await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T02:00:00Z') })).toEqual({ marked: false });
    expect(occurrences.saves).toHaveLength(1);
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).launchedAt.toISOString()).toBe('2030-01-07T01:00:00.000Z');
  });

  it('a launch reported after the date closed changes nothing and is logged', async () => {
    const { mark, close, occurrences, logger } = rig();
    await close.execute(ids);
    expect(await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') })).toEqual({ marked: false, closed: true });
    expect((await occurrences.get({ occurrenceId: id('2030-01-06') })).status).toBe('lapsed');
    expect(logger.events('agenda.occurrence.launched_after_close')).toHaveLength(1);
  });

  it('reads again once when another save got there first', async () => {
    const { mark, occurrences } = rig();
    const real = occurrences.save;
    let raced = false;
    occurrences.save = async (input) => {
      if (!raced) {
        raced = true;
        const other = await occurrences.get({ occurrenceId: input.occurrence.id });
        other.move(LocalDate.parse('2030-01-08'));
        await real({ ...input, occurrence: other, expectedVersion: other.version });
      }
      return real(input);
    };
    expect(await mark.execute({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06'), at: new Date('2030-01-07T01:00:00Z') })).toEqual({ marked: true });
    const stored = await occurrences.get({ occurrenceId: id('2030-01-06') });
    expect(stored.movedTo.toString()).toBe('2030-01-08');
    expect(stored.launchedAt).not.toBeNull();
  });

  it('a malformed date file is skipped and logged; the other dates still close', async () => {
    const twoWeeks = 7 * 24 * 60 * 60 * 1000;
    const { close, occurrences, logger } = rig({ now: after(twoWeeks + 60 * 1000), contents: {} });
    occurrences.corrupt(id('2030-01-06'));
    const result = await close.execute(ids);
    expect(result.closed).toEqual([{ occurrenceId: 'series-a/2030-01-13', outcome: 'lapsed', heldLate: false }]);
    expect(logger.events('agenda.occurrence.invalid_skipped')[0].data).toMatchObject({ seriesId: SERIES, occurrenceId: 'series-a/2030-01-06', code: 'invalid_document' });
    expect(occurrences.saves.map((save) => save.key)).toEqual(['series-a/2030-01-13']);
    await close.execute(ids);
    expect(logger.events('agenda.occurrence.invalid_skipped').map((line) => line.level)).toEqual(['warn', 'debug']);
  });
});
