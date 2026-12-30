// @vitest-environment node
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { RewardsBoardService } from './RewardsBoardService.mjs';
import { EarningsPreviewService } from './EarningsPreviewService.mjs';
import { createEarningsRouter } from '../api/earnings.mjs';
import { validateRuleset } from '../domain/earnings/index.mjs';

const silent = { info() {}, warn() {}, error() {}, debug() {} };
const TZ = 'America/Los_Angeles';
const RULES = validateRuleset({
  revision: 1,
  rules: [
    { id: 'moved', label: 'Moved', kind: 'ring-days', days: 2, reward: { gems: 1 }, award: { category: 'exercise', label: 'Exercise' } },
    { id: 'contest', label: 'Most rings', kind: 'ring-contest', reward: { silver: 5, gems: 1 } },
  ],
});
// Wed 2026-11-04 noon Pacific.
const NOW = '2026-11-04T20:00:00.000Z';
const at = (iso) => Date.parse(iso);

function build({ sessions = {}, mode = 'live', rules = RULES, logger = silent } = {}) {
  const preview = new EarningsPreviewService({
    rules: { get: async () => RULES },
    schoolEvidence: { async schoolWeek() { return {}; } },
    ringEvidence: {
      async standings({ learnerIds }) {
        return learnerIds.map((learnerId) => {
          const mine = (sessions[learnerId] ?? []);
          return { learnerId, rings: mine.reduce((s, x) => s + x.rings, 0), sessions: mine };
        });
      },
    },
    learners: async () => [{ id: 'a', name: 'Kid A' }, { id: 'b', name: 'Kid B' }],
    clock: () => new Date(NOW),
    timezone: TZ,
    logger: silent,
  });
  const economy = {
    hasUser: (id) => id === 'a',
    async getHistory() { return [{ kind: 'earn', source: 'payout', action: 'payout:moved', ref: 'r1:gems', ruleId: 'moved', delta: 1, currency: 'gems' }]; },
    async peekBalance() { return { silver: 3, gold: 0, gems: 4 }; },
  };
  return new RewardsBoardService({ preview, rules: { get: async () => rules }, economy, config: { catalog: () => ({ mode }) }, logger });
}

describe('RewardsBoardService', () => {
  it('groups FINISHED workouts by study day (4 am boundary), so a late-night ride counts for its own day', async () => {
    const board = await build({
      sessions: {
        // Mon 23:30 Pacific and Tue 03:00 Pacific are both Monday's study day; Tue 18:00 is Tuesday.
        a: [
          { sessionId: '1', startMs: at('2026-11-03T07:30:00Z'), rings: 30, final: true },
          { sessionId: '2', startMs: at('2026-11-03T11:00:00Z'), rings: 30, final: true },
          { sessionId: '3', startMs: at('2026-11-04T02:00:00Z'), rings: 30, final: true },
        ],
        // Two days, but Tuesday's ride is still live: one moved day so far.
        b: [
          { sessionId: '4', startMs: at('2026-11-03T07:30:00Z'), rings: 30, final: true },
          { sessionId: '5', startMs: at('2026-11-04T19:00:00Z'), rings: 30, final: false },
        ],
      },
    }).board();
    for (const field of ['categories', 'cells', 'groups', 'totals']) expect(board).not.toHaveProperty(field);
    expect(board.rewards.gems).toMatchObject([{ id: 'contest', state: 'leading', holders: ['a'] }]);
    expect(board.rewards.personal.a).toMatchObject({ gold: 0, gems: [], goals: [{ id: 'moved', state: 'earned' }] });
    expect(board.rewards.personal.b.gold).toBeNull();
  });

  it('economy off: an empty board', async () => {
    expect(await build({ sessions: {}, mode: 'off' }).board()).toMatchObject({ mode: 'off', learners: [], rewards: { gems: [], personal: {} } });
  });

  it('GET /earnings/rewards fails closed without an IAM dispatch', async () => {
    const rewardsBoard = build({ sessions: {} });
    const earningsPreview = { preview() {}, roster() {} };
    const earnRules = { describe() {} };
    const app = express();
    app.use('/earnings', createEarningsRouter({ earningsPreview, earnRules, rewardsBoard, logger: silent }));
    const res = await request(app).get('/earnings/rewards');
    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(rewardsBoard.stats().computed).toBe(0);
  });
});

const monday = '2026-12-28';
function projection({ ledger = [], balance = 0, approved = true } = {}) {
  const rules = { revision: 18, rules: [
    { id: 'game', award: { group: 'games' } }, { id: 'ride', award: { group: 'fitness' } },
    { id: 'play', award: { group: 'games' } },
  ] };
  const roster = ({ week = monday }) => ({
    windows: { school: { from: week }, rings: { from: week + 'T12:00:00Z' } }, today: monday,
    learners: ['a', 'b', 'gone'].map(learnerId => ({
      learnerId, awardWeek: true, totals: { silver: 10 }, pending: { silver: 2 }, lines: [
        { ruleId: 'play', label: learnerId === 'a' ? 'Play' : 'private-sibling-marker', kind: 'activity-days',
          status: 'earned', match: { activity: 'chess' }, progress: { have: 2, need: 2 },
          priced: { reward: { pearls: 1 } }, amount: { pearls: 1 }, pearlGold: 1 },
        ...['ride', 'game'].map(ruleId => ({ ruleId, contest: ruleId, kind: ruleId === 'ride' ? 'ring-contest' : 'activity-contest',
          match: ruleId === 'ride' ? {} : { activity: 'chess-level' }, status: 'earned', count: 7,
          evidence: [{ score: 7 }], winners: ['a', 'b'], priced: { reward: { gems: 1 } },
          prize: { name: 'Ruby', color: '#ee183e', gold: 5 } })),
      ],
    })),
  });
  return new RewardsBoardService({ preview: { roster: args => roster({ week: args.week ?? monday }) },
    rules: { get: () => rules }, config: { catalog: () => ({ mode: 'live',
      week_close: { convert: [{ from: 'silver', to: 'gold', rate: 0.2 }] } }) }, logger: silent,
    weekTerms: { rulesFor: () => rules, closeMs: week => Date.parse(week) + 7 * 86400000 - 1800000, forWeek: week => approved && ({ week, prices: { Ruby: 5, Pearl: 1 }, silverToGold: 0.1 }) },
    economy: {
      peekBalance(id) { if (id === 'b') throw Error('offline'); return { gold: 4, silver: balance }; },
      getHistory: () => [...ledger, { kind: 'earn', delta: 10, at: '2026-12-22T00:00:00Z' },
        { kind: 'convert', ref: 'close:a:2026-12-21', delta: -10, at: '2026-12-27T23:30:00Z' },
        { kind: 'earn', at: '2026-12-28T12:00:00Z', delta: 10 },
        { kind: 'spend', at: '2026-12-29T12:00:00Z', delta: -10 },
        { currency: 'gold', kind: 'convert', ref: 'close:a:2026-12-21:gold', delta: 1 }],
    } });
}

const household = { subjects: ['a', 'b'], peers: ['a', 'b'], contexts: ['earnings'],
  fields: ['identity', 'silver', 'rewards', 'gold'], actions: ['earnings.roster.rewards.read'] };
const display = context => ({ ...household, subjects: ['a'], screen: 'panel', contexts: [context],
  fields: ['identity', 'silver', 'standings', ...(context !== 'arcade' ? ['goals'] : [])], actions: ['room.view'] });

it('Expose only permitted fields', async () => {
  const service = projection();
  const view = await service.view({ scope: { ...household, subjects: ['a'] }, learnerId: 'a', fresh: true });
  expect(view.wallet.available).toBe(0);
  expect(view.period.earned).toBe(10);
  expect(view).toMatchObject({ revision: 18, wallet: { gold: 4 }, period: { spent: 10, pending: 2 },
    settlement: { projected: 6, posted: 0, provisional: true } });
  const fitness = await service.view({ scope: display('fitness'), learnerId: 'a' });
  expect(fitness.wallet).not.toHaveProperty('gold');
  expect(JSON.stringify(fitness)).not.toContain('private-sibling-marker');
  expect(JSON.stringify(fitness)).not.toContain('gone');
  expect(fitness.contests).toMatchObject([{ activity: 'rings', stone: 'Ruby', value: 5, unit: 'rings',
    tied: true, holderIds: ['a','b'], leaderIds: ['a','b'], standings: [{ learnerId: 'a' }, { learnerId: 'b' }] }]);
  expect(fitness.learners).toContainEqual({ learnerId: 'b', name: 'b' });
  expect(fitness.goals).toEqual([]);
  expect(fitness.settlement).toBeNull();
  const all = await service.view({ scope: household });
  expect(all.learners.map(row => row.learnerId)).toEqual(['a','b']);
  expect(all).not.toHaveProperty('rewards');
  expect(all.contests).toHaveLength(2);
});

it('shows the selected School learner game progress and the same contest in Piano and Arcade', async () => {
  const service = projection();
  for (const context of ['school','piano','arcade']) {
    const view = await service.view({ scope: display(context), learnerId: 'a' });
    expect(view.contests).toMatchObject([{ activity: 'chess-level', contexts: expect.arrayContaining(['school','piano','arcade']) }]);
    expect(view.goals).toEqual([]);
    const self = await service.view({ scope: { ...household, subjects: ['a'], peers: ['a'], contexts: [context],
      fields: ['identity','silver','rewards'], actions: ['earnings.history'] }, learnerId: 'a' });
    expect(self.goals.map(g => g.ruleId)).toEqual(['play']);
    expect(JSON.stringify(self)).not.toContain('private-sibling-marker');
    expect(JSON.stringify(view)).not.toContain('private-sibling-marker');
  }
});

it('separates prior posted Gold from this week and preserves unknown wallet amounts', async () => {
  const service = projection();
  const view = await service.view({ scope: household, learnerId: 'a', week: '2026-12-21' });
  expect(view).toMatchObject({ week: '2026-12-21', period: { spent: 0 }, settlement: { posted: 1 } });
  const unavailable = await service.view({ scope: household, learnerId: 'b' });
  expect(unavailable.wallet).toEqual({ available: null, gold: null });
  expect(unavailable.settlement.projected).toBeNull();
});

it('includes available Silver for authorized participants without selecting their goals', async () => {
  const scope = { ...display('fitness'), subjects: ['a','b'] };
  const roster = await projection().view({ scope });
  expect(roster.learners).toMatchObject([{ learnerId: 'a', available: 0 }, { learnerId: 'b', available: null }]);
  expect(roster.goals).toEqual([]);
});

it('keeps posted Silver conversions in closed totals and excludes reversed awards', async () => {
  const week = '2026-12-21';
  const service = projection({ balance: 100, ledger: [
    { kind: 'earn', delta: 100, at: '2026-12-28T12:00:00Z' },
    { id: 'tx:gold', currency: 'gold', delta: 5, meta: { market: { type: 'gem-settlement', links: { week, award: 'Ruby' } } } },
    { id: 'undo:gold', currency: 'gold', delta: -5, meta: { market: { type: 'reversal', links: { reverses: 'tx' } } } },
  ] });
  const view = await service.view({ scope: household, learnerId: 'a', week });
  expect(view.settlement).toMatchObject({ posted: 1, projected: 7 });
});

it('uses current configured close pricing only for current legacy projections', async () => {
  const service = projection({ balance: 10, approved: false });
  const current = await service.view({ scope: household, learnerId: 'a' });
  expect(current.settlement.projected).toBe(8);
  const past = await service.view({ scope: household, learnerId: 'a', week: '2026-12-21' });
  expect(past.settlement.projected).toBeNull();
});

it('leaves future weeks and incomplete historical journals provisional', async () => {
  for (const [week, balance] of [['2026-12-14', 4], ['2027-01-04', 0]]) {
    const service = projection({ balance });
    const { settlement } = await service.view({ scope: household, learnerId: 'a', week });
    expect(settlement).toMatchObject({ projected: null, provisional: true });
  }
});

it('projects outstanding prior Silver across rollover, debit interruption and late earnings', async () => {
  const week = '2026-12-21';
  const ref = 'close:a:' + week;
  const txns = [{ kind: 'earn', delta: 10, at: '2026-12-20T12:00:00Z' },
    { kind: 'earn', delta: 20, at: '2026-12-28T15:00:00Z' }];
  const preview = { roster: () => ({ windows: { school: { from: week } }, today: monday,
    learners: [{ learnerId: 'a', lines: [], totals: { silver: 0 } }] }) };
  const rules = { revision: 1, rules: [] };
  const service = new RewardsBoardService({ preview, rules: { get: () => rules }, config: { catalog: () => ({ mode: 'live' }) },
    weekTerms: { rulesFor: () => rules, forWeek: () => ({ week, prices: {}, silverToGold: 0.1 }),
      closeMs: () => Date.parse('2026-12-27T23:30:00Z') },
    economy: { getHistory: () => txns, peekBalance: () => ({ gold: 0, silver: txns.filter(t => !t.currency).reduce((n,t) => n + t.delta, 0) }) },
    logger: silent });
  const read = async () => (await service.view({ scope: household, learnerId: 'a', week, fresh: true })).settlement;
  expect(await read()).toEqual({ projected: 1, posted: 0, provisional: true });
  txns.push({ kind: 'convert', delta: -10, ref, at: '2026-12-28T15:01:00Z' });
  expect(await read()).toEqual({ projected: 1, posted: 0, provisional: true });
  txns.push({ kind: 'earn', delta: 3, meta: { earnedWeek: week }, at: '2026-12-28T15:02:00Z' });
  expect(await read()).toEqual({ projected: 1.3, posted: 0, provisional: true });
  txns.push({ kind: 'convert', delta: 1, ref: ref + ':gold', currency: 'gold' });
  expect(await read()).toEqual({ projected: 1.3, posted: 1, provisional: true });
  txns.push({ kind: 'spend', delta: -3, at: '2026-12-28T15:03:00Z' });
  expect(await read()).toEqual({ projected: 1, posted: 1, provisional: false });
});

it('preserves a joint result for a self projection and hides inaccessible winners', async () => {
  const service = projection();
  const self = id => service.view({ learnerId: id, scope: { subjects: [id], contexts: ['fitness'],
    fields: ['identity', 'silver', 'rewards'], actions: ['earnings.history'] } });
  expect((await self('a')).contests).toMatchObject([{ status: 'won', holderIds: ['a'], tied: true }]);
  expect((await self('gone')).contests).toMatchObject([{ status: 'unknown', holderIds: [], leaderIds: [] }]);
});

it('J15-C: one kept board answers two learners and a permitted group, each with only its own part', async () => {
  const service = projection();
  const self = id => service.view({ learnerId: id, scope: { subjects: [id], peers: [id], contexts: ['earnings'],
    fields: ['identity', 'silver', 'rewards'], actions: ['earnings.history'] } });
  const group = () => service.view({ scope: { ...household, fields: ['identity', 'silver', 'rewards'] } });
  const [a, b, both, again] = [await self('a'), await self('b'), await group(), await self('a')];
  expect(service.stats()).toMatchObject({ computed: 1, kept: 3 });

  // A zero balance is a value. A wallet that could not be read is unknown.
  expect(a.learners).toEqual([{ learnerId: 'a', name: 'a', available: 0 }]);
  expect(a.wallet).toEqual({ available: 0 });
  expect(b.learners).toEqual([{ learnerId: 'b', name: 'b', available: null }]);
  expect(b.wallet).toEqual({ available: null });
  expect(both.learners.map(row => row.learnerId)).toEqual(['a', 'b']);
  expect(both.goals).toEqual([]);

  // Everyone learns the result was shared. Only the group learns with whom.
  for (const [view, holders] of [[a, ['a']], [b, ['b']], [both, ['a', 'b']]]) {
    for (const contest of view.contests) expect(contest).toMatchObject({ status: 'won', tied: true, holderIds: holders });
  }
  // The wider answer in between changed nothing in the kept board.
  expect(again).toEqual(a);
});

it('J15-C: an earlier week keeps its own earnings apart from the wallet as it stands now', async () => {
  const service = projection();
  const view = await service.view({ scope: household, learnerId: 'a', week: '2026-12-21' });
  expect(view).toMatchObject({ week: '2026-12-21', wallet: { available: 0, gold: 4 }, period: { earned: 10, spent: 0 },
    freshness: { asOf: expect.any(String) } });
});
