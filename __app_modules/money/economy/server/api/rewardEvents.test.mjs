// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEconomyApi } from '../composition/economyApi.mjs';
import { expect, it, onTestFinished, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createEconomyRouter } from './economy.mjs';
import { payoutMeta } from '../application/PayoutService.mjs';
import { RewardsBoardService } from '../application/RewardsBoardService.mjs';
import { createRewardEvents } from '../application/rewardEvents.mjs';
import { createRewardsNotifier, rewardInvalidation, watchRewardsBoardEvidence } from '../composition/earnings.mjs';

const week = '2026-12-28';
const at = '2026-12-29T10:00:00Z';
const payment = (id, currency = 'silver', delta = 2) => ({
  id, currency, at, delta, source: 'payout', kind: 'earn', ruleId: 'rings', meta: { kind: 'ring-threshold', earnedWeek: week },
});
function fixture() {
  const state = { mode: 'live', now: Date.parse(at), station: null, actor: 'admin', transactions: [payment('payment-1')],
    rules: [], prior: {}, results: {}, learner: { learnerId: 'a', lines: [], certifications: [] } };
  const config = { catalog: () => ({ mode: state.mode }) };
  const economy = { getHistory: id => id === 'a' ? state.transactions : [], peekBalance: () => ({ silver: 0 }) };
  const rules = { get: () => ({ rules: state.rules }) };
  const board = new RewardsBoardService({ economy, config, rules, logger: {}, now: () => state.now,
    preview: { roster: () => ({ windows: { school: { from: week } }, learners: [state.learner, { learnerId: 'b', lines: [] }] }) } });
  const rewardEvents = createRewardEvents({ economy, config, board, clock: () => new Date(state.now),
    contestResults: { week: day => day === week ? state.results : state.prior } });
  const app = express();
  app.use((req, res, next) => {
    req.householdId = 'home';
    req.rewardSubjects = () => ['a', 'b'];
    if (state.station) {
      req.screen = { id: state.station, shared: true, householdId: 'home' };
      req.screenAccess = { revision: state.revision ?? 1, operations: state.revoked ? [] : [
        { operation: 'GET /api/v1/economy/events', area: 'fitness', kind: 'view', rewardStandings: true }] };
    } else {
      const actor = { kind: 'account', id: state.actor };
      req.authIdentity = { actor, householdId: 'home', session: { id: 's' } };
      req.accessData = { actor, householdId: 'home', resource: { type: 'router' }, projectionId: 'earnings.roster.rewards.read.response' };
    }
    next();
  });
  app.use(createEconomyRouter({ economyService: economy, displayLearners: () => ['a','b'], rewardEvents }));
  const read = (after, context = 'fitness') => {
    board.invalidate();
    return request(app).get('/events').query({ context, after });
  };
  return { state, read };
}

it('Recover only unseen authorized events', async () => {
  const { state, read } = fixture();
  state.station = 'panel';
  const initial = (await read().expect(200)).body;
  expect(initial.events).toEqual([]);
  state.transactions.push(payment('payment-2'), payment('secret','gold'), { ...payment('school'), meta: { kind: 'section-day' } });
  const recovered = (await read(initial.cursor).expect(200)).body;
  expect(recovered.events.map(e => e.id)).toEqual(['payment-2']);
  expect(recovered.events[0]).toMatchObject({ type: 'silver.earned', subjects: ['a'], contexts: ['fitness'], amount: 2, transactionRef: 'payment-2' });
  expect((await read(initial.cursor)).body.events).toEqual(recovered.events);
  expect((await read(recovered.cursor)).body.events).toEqual([]);
  state.revision = 2;
  const reset = (await read(recovered.cursor).expect(200)).body;
  expect(reset).toMatchObject({ reset: true, events: [] });
  state.transactions.push(payment('payment-3'));
  const next = (await read(reset.cursor).expect(200)).body;
  expect(next.reset).toBe(false);
  expect(next.events.map(e => e.id)).toEqual(['payment-3']);
  state.revoked = true;
  await read(recovered.cursor).expect(403);
});

it('binds the cursor to actor and area and resets expired watermarks', async () => {
  const { state, read } = fixture();
  const { cursor } = (await read().expect(200)).body;
  await read(cursor, 'school').expect(403);
  state.actor = 'other';
  await read(cursor).expect(403);
  state.actor = 'admin';
  state.now += 86400000 * 2;
  state.transactions.push(payment('late'));
  const fresh = (await read(cursor).expect(200)).body;
  expect(fresh.cursor).not.toBe(cursor);
  expect(fresh.events).toEqual([]);
});

it('uses committed references for joint and solo awards, actual deltas and one settled credit', async () => {
  const { state, read } = fixture();
  const goal = { ruleId: 'days', kind: 'ring-days', priced: { reward: { pearls: 1 } }, progress: { have: 1, need: 5 }, status: 'pending' };
  const contest = { ruleId: 'rings', kind: 'ring-contest', count: 1, priced: { reward: { gems: 1 } }, status: 'pending', winners: [] };
  state.learner.lines.push(goal, contest);
  const initial = (await read(undefined, 'earnings').expect(200)).body;
  goal.progress.have = 3;
  contest.winners = ['a'];
  state.learner.certifications.push({ level: 'gold', key: 'piece-1', day: week });
  state.learner.lines.push({ kind: 'milestone', ruleId: 'rung', status: 'earned', match: { activity: 'piano-rung' },
    evidence: [{ key: 'rung-1', day: week, state: 'paid' }] });
  const midway = (await read(initial.cursor, 'earnings').expect(200)).body;
  expect(midway.events.map(e => e.type).sort()).toEqual(['gem.leading','medallion.earned','pearl.progressed','trophy.unlocked']);
  expect(midway.events.find(e => e.type === 'pearl.progressed')).toMatchObject({ delta: 2 });
  const close = { ...payment('credit','gold',1.123456), source: 'week-close', kind: 'convert', meta: { weekId: week } };
  state.transactions.push(close, close, payment('pearl','pearls',0.5));
  state.results = { rings: { winners: ['b','a'], at, contest: 'rings' }, solo: { winners: ['b'], at, contest: 'solo' } };
  const settled = (await read(midway.cursor, 'earnings').expect(200)).body;
  expect(settled.events.map(e => e.type).sort()).toEqual(['gem.shared','gem.won','gold.received','pearl.earned','week.settled']);
  expect(settled.events.find(e => e.type === 'gem.shared')).toMatchObject({ subjects: ['a','b'], amount: 1 });
  expect(settled.events.find(e => e.type === 'pearl.earned').amount).toBe(0.5);
  expect(settled.events.find(e => e.type === 'gold.received').amount).toBe(1.123456);
  expect((await read(settled.cursor, 'earnings')).body.events).toEqual([]);
});

it.each(['off','dry-run'])('suppresses events in %s and resets on reactivation', async mode => {
  const { state, read } = fixture();
  const initial = (await read()).body;
  state.mode = mode;
  state.transactions.push(payment('silent'));
  const silent = (await read(initial.cursor).expect(200)).body;
  expect(silent.events).toEqual([]);
  state.mode = 'live';
  expect((await read(silent.cursor)).body.events).toEqual([]);
});

it('invalidates realtime without sending a private payload', () => {
  const messages = [], listeners = {};
  const eventBus = { subscribe(topic, fn) { listeners[topic] = fn; }, broadcast(...args) { messages.push(args); } };
  let mode = 'live';
  const { notify } = createRewardEvents({ config: { catalog: () => ({ mode }) }, onChanged: rewardInvalidation(eventBus) });
  watchRewardsBoardEvidence({ eventBus, notify });
  listeners['economy.coins-changed']({ userId: 'private' });
  mode = 'dry-run';
  listeners['economy.coins-changed']({ userId: 'private' });
  expect(messages).toEqual([['economy-rewards', { type: 'changed' }]]);
});

it('spaces out what a workout under way tells the screens, and tells everything else at once', () => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const notify = vi.fn(), invalidate = vi.fn();
  const listeners = {};
  const notifier = createRewardsNotifier({ notify, holdMs: 30_000 });
  watchRewardsBoardEvidence({ eventBus: { subscribe: (topic, run) => { listeners[topic] = run; return () => {}; } },
    notify: notifier.notify, rewardsBoard: { invalidate } });
  for (let second = 0; second < 60; second++) {
    listeners['state-gates']({});
    notifier.notify('fitness.session-saved');
    vi.advanceTimersByTime(1000);
  }
  expect(notify).toHaveBeenCalledTimes(3);
  expect(invalidate).toHaveBeenCalledTimes(60);
  listeners['state-gates']({});
  expect(notify).toHaveBeenCalledTimes(3);
  // A payment is told at once, and carries the change that waited.
  listeners['economy.coins-changed']({});
  expect(notify).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(60_000);
  expect(notify).toHaveBeenCalledTimes(4);
  notifier.notify('fitness.session-saved');
  notifier.notify('fitness.session-deleted');
  expect(notify).toHaveBeenCalledTimes(6);
  // The last change is never lost, unless the station stops.
  notifier.notify('state-gates');
  vi.advanceTimersByTime(30_000);
  expect(notify).toHaveBeenCalledTimes(7);
  notifier.notify('state-gates');
  notifier.stop();
  vi.advanceTimersByTime(60_000);
  expect(notify).toHaveBeenCalledTimes(7);
});

it('skips pass refunds and unchanged leaders', async () => {
  const { state, read } = fixture();
  const contest = { ruleId: 'rings', kind: 'ring-contest', count: 1, priced: { reward: { gems: 1 } }, status: 'pending', winners: ['a'] };
  state.learner.lines.push(contest);
  const initial = (await read(undefined, 'earnings')).body;
  contest.count++;
  state.transactions.push({ ...payment('refund'), source: 'pass', action: 'early-pass-refund' });
  expect((await read(initial.cursor, 'earnings')).body.events).toEqual([]);
});

it('notifies once when the result is committed even without individual Gem mints', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'economy-events-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const api = createEconomyApi({ configService: { getHouseholdPath: rel => join(dir, rel),
    getHouseholdAppConfig: () => ({ mode: 'live' }), getHouseholdAppConfigPath: () => join(dir, 'config.yml') },
    logger: { info() {}, warn() {}, error() {}, debug() {} } });
  onTestFinished(() => api.market.stop());
  const messages = [];
  const events = createRewardEvents({ config: api.configProjection, onChanged: rewardInvalidation({ broadcast(...args) { messages.push(args); } }) });
  api.useRewardEvents(events);
  const result = { week, ruleId: 'rings', winners: ['a','b'], contest: 'rings' };
  await api.contestResults.decide(result);
  await api.contestResults.decide(result);
  expect(messages).toEqual([['economy-rewards', { type: 'changed' }]]);
});

it('silently baselines the first reliable progress and certification observations', async () => {
  const { state, read } = fixture();
  const goal = { ruleId: 'days', kind: 'ring-days', priced: { reward: { pearls: 1 } }, status: 'indeterminate' };
  state.learner.lines.push(goal);
  delete state.learner.certifications;
  const initial = (await read(undefined, 'earnings').expect(200)).body;
  goal.status = 'pending';
  goal.progress = { have: 3, need: 5 };
  state.learner.certifications = [{ key: 'earlier', day: week, level: 'silver' }];
  const baseline = (await read(initial.cursor, 'earnings').expect(200)).body;
  expect(baseline.events).toEqual([]);
  goal.progress.have++;
  state.learner.certifications.push({ key: 'new', day: week, level: 'gold' });
  const changes = (await read(baseline.cursor, 'earnings').expect(200)).body;
  expect(changes.events).toHaveLength(2);
  expect(changes.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'pearl.progressed', delta: 1 }),
    expect.objectContaining({ type: 'medallion.earned', ruleId: 'medallions-gold' }),
  ]));
});

it('keeps payments and last week’s contests in the committed area when rules change', async () => {
  const { state, read } = fixture();
  state.station = 'panel';
  state.rules = [{ id: 'reused', kind: 'activity-contest', match: { activity: 'flashcards-score' } }];
  state.transactions.push({ ...payment('school'), ruleId: 'reused', meta: { kind: 'section-day', earnedWeek: '2026-12-21' } });
  state.prior.reused = { winners: ['a'], at, contest: 'activity-contest:flashcards-score' };
  const initial = (await read().expect(200)).body;
  state.rules = [{ id: 'reused', kind: 'ring-contest' }];
  state.transactions.push({ ...payment('ambiguous'), ruleId: 'reused', meta: { kind: 'activity-contest' } });
  state.results.reused = { winners: ['a'], at, contest: 'unknown' };
  const narrowed = (await read(initial.cursor).expect(200)).body;
  expect(narrowed.events).toEqual([]);
  state.transactions.push({ ...payment('piano'), ruleId: 'other', meta: payoutMeta({ kind: 'activity-days', match: { activity: 'piano-practice' } }) },
    { ...payment('fitness'), ruleId: 'retired', meta: payoutMeta({ kind: 'activity-contest', match: { activity: 'race' } }) });
  state.prior.retired = { winners: ['a','b'], at, contest: 'activity-contest:race' };
  const current = (await read(narrowed.cursor).expect(200)).body;
  expect(current.events).toHaveLength(2);
  expect(current.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'silver.earned', transactionRef: 'fitness' }),
    expect.objectContaining({ type: 'gem.shared', week: '2026-12-21', subjects: ['a','b'] }),
  ]));
});

it('remembers certifications through a multi-day evidence outage with live cursors', async () => {
  const { state, read } = fixture();
  const original = { key: 'old', day: week, level: 'silver' };
  state.learner.certifications = [original];
  let { cursor } = (await read(undefined, 'earnings').expect(200)).body;
  delete state.learner.certifications;
  for (let i = 0; i < 3; i++) {
    state.now += 12 * 3600000;
    const next = (await read(cursor, 'earnings').expect(200)).body;
    expect(next.reset).toBe(false);
    cursor = next.cursor;
  }
  state.learner.certifications = [original, { key: 'new', day: week, level: 'gold' }];
  expect((await read(cursor, 'earnings').expect(200)).body.events)
    .toMatchObject([{ type: 'medallion.earned', ruleId: 'medallions-gold' }]);
});
