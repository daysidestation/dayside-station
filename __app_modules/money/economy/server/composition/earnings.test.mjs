// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { PayoutService } from "../application/PayoutService.mjs";
import { startEconomyJobs, startEconomyPayouts, startWeekClose } from "./earnings.mjs";

function fakeTimers() {
  let now = 0;
  let seq = 0;
  const due = new Map();
  return {
    timers: {
      setTimeout: (fn, ms) => { const id = ++seq; due.set(id, { fn, at: now + ms }); return id; },
      clearTimeout: (id) => { due.delete(id); },
    },
    async advance(ms) {
      now += ms;
      for (const [id, t] of [...due]) if (t.at <= now) { due.delete(id); t.fn(); }
      await new Promise((r) => setImmediate(r));
    },
    pending: () => due.size,
  };
}

function fakeBus() {
  const handlers = new Map();
  return {
    subscribe: vi.fn((topic, fn) => { handlers.set(topic, fn); return () => handlers.delete(topic); }),
    emit: (topic, payload) => handlers.get(topic)?.(payload),
    topics: () => [...handlers.keys()],
  };
}

// The study day the preview calls "today" (PayoutService.currentStudyDay):
// Wednesday is inside the Monday–Wednesday grace window, Friday is not.
const WEDNESDAY = '2026-09-30';
const FRIDAY = '2026-10-02';

const T0 = 1_800_000_000_000;
const SUNDAY_START = 42;
const GRACE = 5000;
const WINDOW = 30 * 60 * 1000 + GRACE;

function setup({ mode = 'live', settle = async () => ({}), settleAll = async () => ({}), now = WEDNESDAY, enabled = true, startupMs = null } = {}) {
  const state = { mode, today: now };
  const clock = fakeTimers();
  const bus = fakeBus();
  const tasks = new Map();
  const scheduler = { registerTask: vi.fn((key, cron, fn) => tasks.set(key, { cron, fn })) };
  const payoutService = { settle: vi.fn(settle), settleAll: vi.fn(settleAll), currentStudyDay: vi.fn(() => state.today), studyDayFor: vi.fn((ms) => (ms === SUNDAY_START ? '2026-09-27' : state.today)) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const wiring = startEconomyPayouts({
    payoutService, config: { catalog: () => ({ mode: state.mode }) }, eventBus: bus, scheduler, logger, enabled,
    debounceMs: 30_000, startupMs, timers: clock.timers, now: () => T0,
  });
  return { state, clock, bus, tasks, scheduler, payoutService, logger, wiring };
}

describe('startEconomyPayouts: a workout becoming final', () => {
  const ended = (over = {}) => ({ sessionId: '20261109120000', learnerIds: ['test-learner', 'test-learner-b'], endMs: T0, finalized: true, ...over });
  const open = (over = {}) => ended({ finalized: false, eligibleAtMs: T0 + 30 * 60_000, ...over });

  it('a finalized end settles every learner now, fresh', async () => {
    const { bus, payoutService, clock, logger } = setup();
    bus.emit('fitness.session.ended', ended());
    await clock.advance(0);
    expect(payoutService.settle.mock.calls.map(([a]) => a)).toEqual([
      { learnerId: 'test-learner', week: null, fresh: true },
      { learnerId: 'test-learner-b', week: null, fresh: true },
    ]);
    expect(logger.info).toHaveBeenCalledWith('economy.payout.fitness-trigger', { sessionId: '20261109120000', learners: ['test-learner', 'test-learner-b'], reason: 'finalized' });
  });

  it('a ride that started in last week settles into last week; this week passes null', async () => {
    const { bus, payoutService, clock } = setup({ now: '2026-09-28' });
    bus.emit('fitness.session.ended', ended({ startMs: SUNDAY_START, learnerIds: ['test-learner'] }));
    await clock.advance(0);
    expect(payoutService.settle).toHaveBeenCalledWith({ learnerId: 'test-learner', week: '2026-09-21', fresh: true });
    bus.emit('fitness.session.ended', ended({ sessionId: 'later', startMs: 7, learnerIds: ['test-learner'] }));
    await clock.advance(0);
    expect(payoutService.settle).toHaveBeenLastCalledWith({ learnerId: 'test-learner', week: null, fresh: true });
  });

  it('a repeated finalized end for the same session settles once', async () => {
    const { bus, payoutService, clock } = setup();
    bus.emit('fitness.session.ended', ended());
    bus.emit('fitness.session.ended', ended());
    await clock.advance(0);
    expect(payoutService.settle).toHaveBeenCalledTimes(2);
  });

  it.each([15, 30, 45])('an unfinalized end settles once, 5 s after the time Fitness published (%i minute window)', async (minutes) => {
    const { bus, payoutService, clock, logger } = setup();
    const wait = minutes * 60_000 + GRACE;
    bus.emit('fitness.session.ended', ended({ finalized: false, eligibleAtMs: T0 + minutes * 60_000 }));
    await clock.advance(wait - 1);
    expect(payoutService.settle).not.toHaveBeenCalled();
    await clock.advance(1);
    expect(payoutService.settle).toHaveBeenCalledTimes(2);
    expect(payoutService.settle.mock.calls[0][0]).toMatchObject({ fresh: true });
    expect(logger.info).toHaveBeenCalledWith('economy.payout.fitness-trigger', expect.objectContaining({ reason: 'window' }));
    expect(clock.pending()).toBe(0);
  });

  it('an unfinalized end with no eligible time (the older event) settles at once: the evidence decides, the hourly check pays it later', async () => {
    const { bus, payoutService, clock, logger } = setup();
    bus.emit('fitness.session.ended', ended({ finalized: false, learnerIds: ['test-learner'] }));
    await clock.advance(0);
    expect(payoutService.settle.mock.calls).toEqual([[{ learnerId: 'test-learner', week: null, fresh: true }]]);
    expect(logger.info).toHaveBeenCalledWith('economy.payout.fitness-trigger', expect.objectContaining({ reason: 'no-eligible-time' }));
    expect(clock.pending()).toBe(0);
  });

  it('a second end for the same session replaces the pending timer', async () => {
    const { bus, payoutService, clock } = setup();
    bus.emit('fitness.session.ended', open());
    bus.emit('fitness.session.ended', open({ learnerIds: ['test-learner'] }));
    expect(clock.pending()).toBe(1);
    await clock.advance(WINDOW);
    expect(payoutService.settle).toHaveBeenCalledTimes(1);
  });

  it('a finalized end cancels the pending window settle', async () => {
    const { bus, payoutService, clock } = setup();
    bus.emit('fitness.session.ended', open());
    bus.emit('fitness.session.ended', ended({ learnerIds: ['test-learner'] }));
    await clock.advance(WINDOW);
    expect(payoutService.settle).toHaveBeenCalledTimes(1);
  });

  it('a Sunday ride that turns final on Monday pays Sunday\'s week, with or without a start (C02.5)', async () => {
    const { state, bus, payoutService, clock } = setup({ now: '2026-09-27' });
    const late = { finalized: false, eligibleAtMs: T0 + 30 * 60_000, learnerIds: ['test-learner'], endMs: SUNDAY_START };
    bus.emit('fitness.session.ended', ended({ ...late, sessionId: 'with', startMs: SUNDAY_START }));
    bus.emit('fitness.session.ended', ended({ ...late, sessionId: 'without' }));
    bus.emit('fitness.session.ended', ended({ ...late, sessionId: 'nan', startMs: NaN }));
    state.today = '2026-09-28'; // the study day rolls over while the window is open
    await clock.advance(WINDOW);
    expect(payoutService.settle.mock.calls).toEqual(Array(3).fill([{ learnerId: 'test-learner', week: '2026-09-21', fresh: true }]));
  });

  it('a roster correction inside the minute settles again, into the ride\'s own week, off fresh evidence (J15-B)', async () => {
    const { bus, payoutService, clock } = setup({ now: FRIDAY }); // past the Monday to Wednesday reconcile
    const sunday = ended({ learnerIds: ['test-learner'], endMs: SUNDAY_START });
    bus.emit('fitness.session.ended', sunday);
    bus.emit('fitness.session.ended', { ...sunday, learnerIds: ['test-learner', 'test-learner-b'] });
    bus.emit('fitness.session.ended', { ...sunday, learnerIds: ['test-learner-b', 'test-learner'] }); // the same roster again
    await clock.advance(0);
    const settled = (learnerId) => [{ learnerId, week: '2026-09-21', fresh: true }];
    expect(payoutService.settle.mock.calls).toEqual([settled('test-learner'), settled('test-learner'), settled('test-learner-b')]);
  });

  it('catalog off: nothing settles, nothing is scheduled', async () => {
    const { bus, payoutService, clock } = setup({ mode: 'off' });
    bus.emit('fitness.session.ended', ended());
    bus.emit('fitness.session.ended', open({ sessionId: 'x' }));
    await clock.advance(WINDOW);
    expect(payoutService.settle).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
  });

  it('stop() drops a pending window settle', async () => {
    const { bus, payoutService, clock, wiring } = setup();
    bus.emit('fitness.session.ended', open());
    wiring.stop();
    await clock.advance(WINDOW);
    expect(payoutService.settle).not.toHaveBeenCalled();
  });
});

describe('startEconomyPayouts', () => {
  it('subscribes to school outcomes, day completion, piano lessons and story reads, and registers the hourly reconcile', () => {
    const { bus, scheduler } = setup();
    expect(bus.topics()).toEqual([
      'school.session.outcome-recorded', 'school.completion.state-observed', 'piano.lesson.completed', 'school',
      'fitness.session.ended',
    ]);
    expect(scheduler.registerTask).toHaveBeenCalledWith('economy:payout-reconcile', '0 * * * *', expect.any(Function));
  });

  it('disabled (no cron on this backend): no subscriptions, no task, one info line', () => {
    const { bus, scheduler, logger } = setup({ enabled: false });
    expect(bus.subscribe).not.toHaveBeenCalled();
    expect(scheduler.registerTask).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('economy.payout.disabled', expect.any(Object));
  });

  it('a grade change for last week\'s session settles last week', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a', sessionId: 's1', studyDay: '2026-09-24' });
    await clock.advance(30_000);
    expect(payoutService.settle).toHaveBeenCalledWith({ learnerId: 'learner-a', week: '2026-09-21' });
  });

  it('debounces per learner and week: this week and last week settle separately', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a', studyDay: '2026-09-24' });
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a', studyDay: '2026-09-25' });
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a', studyDay: '2026-09-29' }); // this week
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a' });
    await clock.advance(30_000);
    expect(payoutService.settle.mock.calls.map(([a]) => a)).toEqual([
      { learnerId: 'learner-a', week: '2026-09-21' }, { learnerId: 'learner-a', week: null },
    ]);
  });

  it('the reconcile also settles last week Monday to Wednesday', async () => {
    const { tasks, payoutService } = setup({ now: WEDNESDAY });
    await tasks.get('economy:payout-reconcile').fn();
    expect(payoutService.settleAll.mock.calls.map(([a]) => a)).toEqual([{ week: null }, { week: '2026-09-21' }]);
  });

  it('a failing current-week reconcile still settles last week', async () => {
    let calls = 0;
    const { tasks, payoutService, logger } = setup({ settleAll: async () => { calls += 1; if (calls === 1) throw new Error('roster down'); return {}; } });
    await tasks.get('economy:payout-reconcile').fn();
    expect(payoutService.settleAll.mock.calls.map(([a]) => a)).toEqual([{ week: null }, { week: '2026-09-21' }]);
    expect(logger.warn).toHaveBeenCalledWith('economy.payout.failed', expect.objectContaining({ error: 'roster down' }));
  });

  it('"today" is the preview\'s own study day, so the grace window and week: null cannot drift', async () => {
    const { tasks, payoutService } = setup({ now: '2026-09-28' }); // a Monday by the preview's boundary
    await tasks.get('economy:payout-reconcile').fn();
    expect(payoutService.currentStudyDay).toHaveBeenCalled();
    expect(payoutService.settleAll.mock.calls.map(([a]) => a)).toEqual([{ week: null }, { week: '2026-09-21' }]);
  });

  it('catches up once after a start, and again when a workout still open then becomes final', async () => {
    const settleAll = async () => ({ learners: [
      { learnerId: 'learner-a', minted: ['x'], held: 2, failed: 0, waiting: [T0 + 10 * 60_000] },
      { learnerId: 'learner-b', minted: [], held: 1, failed: 0, waiting: [] }] });
    const { clock, payoutService, logger } = setup({ now: FRIDAY, startupMs: 45_000, settleAll });
    expect(payoutService.settleAll).not.toHaveBeenCalled();
    await clock.advance(45_000);
    expect(payoutService.settleAll.mock.calls).toEqual([[{ week: null }]]);
    expect(logger.info).toHaveBeenCalledWith('economy.payout.reconcile',
      { reason: 'startup', learners: 2, minted: 1, held: 3, failed: 0, waiting: 1, failedWeeks: 0, ms: 0 });
    expect(payoutService.settle).not.toHaveBeenCalled();
    await clock.advance(10 * 60_000 + GRACE);
    expect(payoutService.settle.mock.calls).toEqual([[{ learnerId: 'learner-a', week: null, fresh: true }]]);
  });

  it('says why an hourly run did nothing, and when a finished workout will be paid', async () => {
    const { bus, tasks, logger, state } = setup();
    bus.emit('fitness.session.ended', { sessionId: 'w', learnerIds: ['learner-a'], endMs: T0, finalized: false, eligibleAtMs: T0 + 60_000 });
    expect(logger.info).toHaveBeenCalledWith('economy.payout.workout-waiting',
      { sessionId: 'w', learners: ['learner-a'], payAt: new Date(T0 + 60_000 + GRACE).toISOString() });
    state.mode = 'off';
    await tasks.get('economy:payout-reconcile').fn();
    expect(logger.info).toHaveBeenCalledWith('economy.payout.reconcile-skipped', { reason: 'hourly', why: 'payouts are off' });
  });

  it('the reconcile settles only the current week from Thursday on', async () => {
    const { tasks, payoutService } = setup({ now: FRIDAY });
    await tasks.get('economy:payout-reconcile').fn();
    expect(payoutService.settleAll.mock.calls.map(([a]) => a)).toEqual([{ week: null }]);
  });

  it('debounces per learner: a burst of outcomes settles once, 30 s after the last', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a', sessionId: 's1' });
    await clock.advance(20_000);
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a', sessionId: 's2' });
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-b', sessionId: 's3' });
    await clock.advance(20_000);
    expect(payoutService.settle).not.toHaveBeenCalled();
    await clock.advance(10_000);
    expect(payoutService.settle.mock.calls.map(([a]) => a)).toEqual([
      { learnerId: 'learner-a', week: null }, { learnerId: 'learner-b', week: null },
    ]);
  });

  it('a piano lesson settles its player (the payload names them userId)', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('piano.lesson.completed', { userId: 'learner-a', plexId: 'plex:1' });
    await clock.advance(30_000);
    expect(payoutService.settle).toHaveBeenCalledWith({ learnerId: 'learner-a', week: null });
  });

  it('a day turning green settles that learner, without waiting for the hourly reconcile', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school.completion.state-observed', {
      learnerId: 'learner-a', studyDate: WEDNESDAY, state: 'complete', previousState: 'incomplete',
    });
    await clock.advance(30_000);
    expect(payoutService.settle.mock.calls.map(([a]) => a)).toEqual([{ learnerId: 'learner-a', week: null }]);
  });

  it('a completion fact naming last week (studyDate) settles last week', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school.completion.state-observed', { learnerId: 'learner-a', studyDate: '2026-09-25', state: 'complete' });
    await clock.advance(30_000);
    expect(payoutService.settle).toHaveBeenCalledWith({ learnerId: 'learner-a', week: '2026-09-21' });
  });

  it('a story read or a day bypass on the school broadcast settles; other school events do not', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school', { event: 'story-read', learnerId: 'learner-a' });
    bus.emit('school', { event: 'session-issued', learnerId: 'learner-b' });
    await clock.advance(30_000);
    bus.emit('school', { event: 'program-day-bypass-changed', learnerId: 'learner-c' });
    await clock.advance(30_000);
    expect(payoutService.settle.mock.calls.map(([a]) => a.learnerId)).toEqual(['learner-a', 'learner-c']);
  });

  it('settles two seconds after the last fact by default', async () => {
    const clock = fakeTimers();
    const bus = fakeBus();
    const payoutService = { settle: vi.fn(async () => ({})), settleAll: vi.fn(), currentStudyDay: () => WEDNESDAY };
    startEconomyPayouts({ payoutService, config: { catalog: () => ({ mode: 'live' }) }, eventBus: bus,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }, timers: clock.timers });
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a' });
    await clock.advance(1_999);
    expect(payoutService.settle).not.toHaveBeenCalled();
    await clock.advance(1);
    expect(payoutService.settle).toHaveBeenCalledTimes(1);
  });

  it('ignores a payload with no learner', async () => {
    const { bus, clock, payoutService } = setup();
    bus.emit('school.session.outcome-recorded', { sessionId: 's1' });
    bus.emit('piano.lesson.completed', null);
    await clock.advance(30_000);
    expect(payoutService.settle).not.toHaveBeenCalled();
  });

  it('off: events and the reconcile do nothing; a reload to live takes effect', async () => {
    const { state, bus, clock, tasks, payoutService } = setup({ mode: 'off' });
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a' });
    await tasks.get('economy:payout-reconcile').fn();
    expect(clock.pending()).toBe(0);
    expect(payoutService.settleAll).not.toHaveBeenCalled();
    state.mode = 'live';
    await tasks.get('economy:payout-reconcile').fn();
    expect(payoutService.settleAll).toHaveBeenCalledWith({ week: null });
  });

  it('a failing settle is logged, never thrown into the bus or the scheduler', async () => {
    const boom = async () => { throw new Error('ledger unreadable'); };
    const { bus, clock, tasks, logger } = setup({ settle: boom, settleAll: boom });
    expect(() => bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a' })).not.toThrow();
    await clock.advance(30_000);
    await expect(tasks.get('economy:payout-reconcile').fn()).resolves.toBeUndefined();
    expect(logger.warn.mock.calls.map(([event, data]) => [event, data.learnerId, data.error])).toEqual([
      ['economy.payout.failed', 'learner-a', 'ledger unreadable'],
      ['economy.payout.failed', null, 'ledger unreadable'], // this week
      ['economy.payout.failed', null, 'ledger unreadable'], // last week (Wednesday: grace window)
    ]);
  });

  it('a corrupt ledger on the event path is logged at error', async () => {
    const corrupt = Object.assign(new Error('shard is not a list'), { code: 'CORRUPT_LEDGER' });
    const { bus, clock, logger } = setup({ settle: async () => { throw corrupt; } });
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a' });
    await clock.advance(30_000);
    expect(logger.error).toHaveBeenCalledWith('economy.payout.failed', expect.objectContaining({ learnerId: 'learner-a', code: 'CORRUPT_LEDGER' }));
  });

  it('a piano player who is not on the roster is a debug line, not a failure', async () => {
    const { bus, clock, logger } = setup({ settle: async () => { throw new EntityNotFoundError('learner', 'guest'); } });
    bus.emit('piano.lesson.completed', { userId: 'guest' });
    await clock.advance(30_000);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith('economy.payout.unknown-learner', expect.objectContaining({ learnerId: 'guest' }));
  });

  it('works without a scheduler or a bus, and stop() unsubscribes, drops pending settles and idles the task', async () => {
    expect(() => startEconomyPayouts({ payoutService: {}, config: { catalog: () => ({ mode: 'live' }) } })).not.toThrow();
    const { bus, clock, wiring, payoutService, tasks } = setup();
    const handler = bus.subscribe.mock.calls[0][1];
    bus.emit('school.session.outcome-recorded', { learnerId: 'learner-a' });
    wiring.stop();
    await clock.advance(30_000);
    expect(bus.topics()).toEqual([]);
    handler({ learnerId: 'learner-a' }); // a bus that still holds the handler
    await clock.advance(30_000);
    await tasks.get('economy:payout-reconcile').fn(); // the scheduler has no unregister
    expect(payoutService.settle).not.toHaveBeenCalled();
    expect(payoutService.settleAll).not.toHaveBeenCalled();
  });
});

describe('one bus, one settlement per household (IF13.5)', () => {
  // A bus as the server has it: every subscriber hears every fact.
  function sharedBus() {
    const handlers = new Map();
    return {
      subscribe: (topic, fn) => { handlers.set(topic, [...(handlers.get(topic) ?? []), fn]); return () => handlers.set(topic, handlers.get(topic).filter((h) => h !== fn)); },
      emit: (topic, payload) => (handlers.get(topic) ?? []).forEach((fn) => fn(payload)),
      count: () => [...handlers.values()].flat().length,
    };
  }
  const logger = { info() {}, warn: vi.fn(), error() {}, debug() {} };
  const REF = 'earn:test-learner:rings:2026-09-28:on-time';
  // The real payout service over a home's own preview and ledger. `calls` counts
  // settles, `writes` counts ledger entries.
  function home(eventBus, householdId, { silver = 5, mode = 'live' } = {}) {
    const clock = fakeTimers();
    const state = { silver, mode };
    const writes = [];
    const paid = () => writes.reduce((sum, w) => sum + w.delta, 0);
    const payout = new PayoutService({
      preview: { currentStudyDay: () => WEDNESDAY, studyDayFor: () => WEDNESDAY, roster: async () => ({ learners: [] }),
        preview: async () => ({ windows: { school: { from: '2026-09-28' } }, lines: [{ ref: REF, ruleId: 'rings', kind: 'unit', status: 'earned', amount: { silver: state.silver } }] }) },
      economy: { getHistory: async () => writes, mint: async (_id, { amount, ref, kind, currency }) => {
        const owed = amount - paid();
        if (owed > 0) writes.push({ ref, kind, currency, delta: owed });
        return { minted: Math.max(0, owed), txnId: `t${writes.length}` };
      } },
      config: { catalog: () => ({ mode: state.mode }) }, logger,
    });
    const settle = vi.spyOn(payout, 'settle');
    const start = () => startEconomyPayouts({ payoutService: payout, config: { catalog: () => ({ mode: state.mode }) }, householdId, eventBus, logger, startupMs: null, timers: clock.timers, now: () => T0 });
    return { clock, state, writes, settle, start };
  }
  const ride = (over = {}) => ({ sessionId: 's1', learnerIds: ['test-learner'], startMs: T0 - 1000, endMs: T0, finalized: true, ...over });
  const drain = async (...homes) => { for (let i = 0; i < 3; i++) for (const h of homes) await h.clock.advance(2_000); };

  it('starting twice settles once, and says so', async () => {
    const bus = sharedBus();
    const one = home(bus, 'home-one'); const again = home(bus, 'home-one');
    const first = one.start();
    const listeners = bus.count();
    expect(again.start()).toBe(first);
    expect(bus.count()).toBe(listeners);
    expect(logger.warn).toHaveBeenCalledWith('economy.payout.already-started', { householdId: 'home-one' });
    bus.emit('fitness.session.ended', ride());
    bus.emit('school.session.outcome-recorded', { learnerId: 'test-learner' });
    await drain(one, again);
    expect([one.settle.mock.calls.length, again.settle.mock.calls.length]).toEqual([2, 0]);
    expect([one.writes.length, again.writes.length]).toEqual([1, 0]);
  });

  it('stop during the debounce cancels it, takes every listener off, and a later start works', async () => {
    const bus = sharedBus();
    const one = home(bus, 'home-one');
    const wiring = one.start();
    bus.emit('school.session.outcome-recorded', { learnerId: 'test-learner' });
    wiring.stop();
    await drain(one);
    expect([bus.count(), one.clock.pending(), one.settle.mock.calls.length, one.writes.length]).toEqual([0, 0, 0, 0]);
    one.start();
    bus.emit('fitness.session.ended', ride());
    await drain(one);
    expect([one.settle.mock.calls.length, one.writes.length]).toEqual([1, 1]);
  });

  it('two homes on one bus with the same learner and session IDs do not cross', async () => {
    const bus = sharedBus();
    const one = home(bus, 'home-one'); const two = home(bus, 'home-two');
    one.start(); two.start();
    bus.emit('fitness.session.ended', ride({ householdId: 'home-two' }));
    bus.emit('school.session.outcome-recorded', { learnerId: 'test-learner', householdId: 'home-two' });
    await drain(one, two);
    expect([one.settle.mock.calls.length, two.settle.mock.calls.length]).toEqual([0, 2]);
    expect([one.writes.length, two.writes.length]).toEqual([0, 1]);
  });

  it('payout controls: a repeat writes nothing, growth tops up, zero and a dry run write nothing', async () => {
    const bus = sharedBus();
    const one = home(bus, 'home-one');
    one.start();
    const ends = async (endMs) => { bus.emit('fitness.session.ended', ride({ endMs })); await drain(one); return one.writes.map((w) => w.delta); };
    one.state.silver = 0;
    expect(await ends(T0)).toEqual([]);
    one.state.silver = 5; one.state.mode = 'dry-run';
    expect(await ends(T0 + 1)).toEqual([]);
    one.state.mode = 'live';
    expect(await ends(T0 + 2)).toEqual([5]);
    expect(await ends(T0 + 3)).toEqual([5]);
    one.state.silver = 8;
    expect(await ends(T0 + 4)).toEqual([5, 3]);
    expect(one.settle).toHaveBeenCalledTimes(5);
  });
});

describe('startEconomyJobs', () => {
  const quietLogger = () => { const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }; l.child = () => l; return l; };
  function jobs(over = {}) {
    const bus = fakeBus();
    const tasks = new Map();
    const runtime = {
      payoutService: { settle: vi.fn(async () => ({})), settleAll: vi.fn(async () => ({})), currentStudyDay: () => WEDNESDAY, studyDayFor: () => WEDNESDAY },
      weekCloseService: { close: vi.fn(async () => ({})), recover: vi.fn(async () => ({})) },
      evidenceWatch: { stop: vi.fn() },
      ...over,
    };
    const logger = quietLogger();
    const handle = startEconomyJobs({ runtime, config: { catalog: () => ({ mode: 'live', week_close: { cron: '30 23 * * 0' } }) }, householdId: 'home-one',
      eventBus: bus, scheduler: { registerTask: (key, _cron, fn) => tasks.set(key, fn) }, logger });
    return { bus, tasks, runtime, logger, handle };
  }

  it('starts the payouts and the week close, and one stop ends both with the board watch', async () => {
    const { bus, tasks, runtime, handle } = jobs();
    expect([...tasks.keys()].sort()).toEqual(['economy:payout-reconcile', 'economy:week-close', 'economy:week-close-recover']);
    handle.stop();
    expect(bus.topics()).toEqual([]);
    for (const run of tasks.values()) await run();
    expect(runtime.payoutService.settleAll).not.toHaveBeenCalled();
    expect(runtime.weekCloseService.close).not.toHaveBeenCalled();
    expect(runtime.evidenceWatch.stop).toHaveBeenCalledTimes(1);
  });

  it('a runtime that did not build starts nothing, and stop is still safe', () => {
    const { bus, handle } = jobs({ payoutService: undefined });
    expect(bus.topics()).toEqual([]);
    expect(() => handle.stop()).not.toThrow();
  });
});

describe('startWeekClose', () => {
  function setupClose({ mode = 'live', cron = '30 23 * * 0', close = async () => ({}), enabled = true, catalog = null } = {}) {
    const state = { mode, cron };
    const tasks = new Map();
    const scheduler = { registerTask: vi.fn((key, c, fn) => tasks.set(key, { cron: c, fn })) };
    const weekCloseService = { close: vi.fn(close) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const config = { catalog: catalog ?? (() => ({ mode: state.mode, week_close: { cron: state.cron, convert: [] } })) };
    const wiring = startWeekClose({ weekCloseService, config, scheduler, logger, enabled });
    return { state, tasks, scheduler, weekCloseService, logger, wiring };
  }

  it('registers economy:week-close on the catalog cron; the task closes the week the service resolves', async () => {
    const { scheduler, tasks, weekCloseService } = setupClose();
    expect(scheduler.registerTask).toHaveBeenCalledWith('economy:week-close', '30 23 * * 0', expect.any(Function));
    await tasks.get('economy:week-close').fn();
    expect(weekCloseService.close).toHaveBeenCalledWith({});
  });

  it.each([['null', null], ['empty', ''], ['blank', '  ']])('a %s cron registers nothing and says so once', (_label, cron) => {
    const { scheduler, logger } = setupClose({ cron });
    expect(scheduler.registerTask).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('economy.week-close.no-cron', expect.any(Object));
  });

  it('disabled (no cron on this backend): registers nothing, one info line', () => {
    const { scheduler, logger } = setupClose({ enabled: false });
    expect(scheduler.registerTask).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('economy.week-close.disabled', expect.any(Object));
  });

  it('a catalog that cannot be read at boot registers nothing and warns', () => {
    const { scheduler, logger } = setupClose({ catalog: () => { throw new Error('bad yaml'); } });
    expect(scheduler.registerTask).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('economy.week-close.failed', expect.objectContaining({ error: 'bad yaml' }));
  });

  it('registers even while off, so a reload to live needs no restart; the close itself reads the mode', async () => {
    const { tasks, scheduler, weekCloseService } = setupClose({ mode: 'off' });
    expect(scheduler.registerTask).toHaveBeenCalledWith('economy:week-close', '30 23 * * 0', expect.any(Function));
    await tasks.get('economy:week-close').fn();
    expect(weekCloseService.close).toHaveBeenCalledWith({});
  });

  it('a failing close is logged, never thrown into the scheduler; a corrupt ledger is error', async () => {
    const corrupt = Object.assign(new Error('shard is not a list'), { code: 'CORRUPT_LEDGER' });
    let err = new Error('roster down');
    const { tasks, logger } = setupClose({ close: async () => { throw err; } });
    await expect(tasks.get('economy:week-close').fn()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('economy.week-close.failed', expect.objectContaining({ error: 'roster down' }));
    err = corrupt;
    await tasks.get('economy:week-close').fn();
    expect(logger.error).toHaveBeenCalledWith('economy.week-close.failed', expect.objectContaining({ code: 'CORRUPT_LEDGER' }));
  });

  it('stop() idles the task', async () => {
    const { tasks, wiring, weekCloseService } = setupClose();
    wiring.stop();
    await tasks.get('economy:week-close').fn();
    expect(weekCloseService.close).not.toHaveBeenCalled();
  });
});
