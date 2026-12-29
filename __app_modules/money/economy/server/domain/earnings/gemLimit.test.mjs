import { expect, it } from 'vitest';
import { defaultDraw, gemPrizes } from '../../../portable/gemPrizes.mjs';
import { defaultGemRules } from '../../../portable/gemRegistry.mjs';
import { weeklyRewards } from './rewards.mjs';
import { weeklyDraw, awardContests } from '../../application/weeklyDraw.mjs';
import { validateRuleset } from './ruleset.mjs';
import { evaluateEarnings } from './evaluate.mjs';

const from = '2026-12-28';
const raw = { awardsFrom: from, gemLimits: [{ from, maxPerUser: 1 }, { from: '2027-01-04', maxPerUser: null }],
  rules: ['chess-level', 'checkers-level', 'race'].map(id => ({
    id, label: id, kind: 'activity-contest', match: { activity: id }, award: { category: id },
    effective: { from }, tie: 'split', reward: { gems: 1 },
  })) };
const ruleset = validateRuleset(raw);
const contest = (...scores) => ({ closed: true, standings: scores.map((score, i) => ({ learnerId: 'abc'[i], score })) });
const contests = { 'chess-level': contest(8, 8, 1), 'checkers-level': contest(10, 7, 3), race: contest(5, 2, 0) };
function price(learnerId, changes = {}) {
  return evaluateEarnings({ learnerId, ruleset, contests, graceOver: { school: true },
    windows: { school: { from, to: '2027-01-03' } }, ...changes });
}
it('counts both joint holders and selects the next positive score, leaving an exhausted contest unclaimed', () => {
  for (const id of ['a', 'b', 'c']) {
    const { lines } = price(id);
    expect(lines.map(l => l.winners)).toEqual([['a', 'b'], ['c'], []]);
    expect(lines[1].amount.gems).toBe(id === 'c' ? 1 : 0);
  }
});
it('honors a later recorded win first and does not count open leads', () => {
  expect(price('b', { decided: { race: { contest: 'activity-contest:race', winners: ['a'] } } }).lines[0].winners).toEqual(['b']);
  const live = { ...contests, 'chess-level': { ...contest(3, 1), closed: false } };
  expect(price('a', { contests: live }).lines[1].winners).toEqual(['a']);
});
it('allows unlimited wins from the removal date and rejects fractional caps', () => {
  const windows = { school: { from: '2027-01-04', to: '2027-01-10' } };
  expect(price('a', { windows }).lines.map(l => l.winners)).toEqual([['a', 'b'], ['a'], ['a']]);
  expect(validateRuleset({ ...raw, gemLimits: [{ from: new Date(from), maxPerUser: 1 }] }).gemLimits[0].from).toBe(from);
  for (const maxPerUser of [0, -1, 1.5]) expect(() => validateRuleset({ ...raw, gemLimits: [{ from, maxPerUser }] })).toThrow();
});

it('excludes both prior holders only in their event and can require two eligible positive scores', () => {
  const previousWins = new Map([['activity-contest:chess-level', new Set(['a','b'])]]);
  const options = requireTwo => ({ previousWins, ruleset: validateRuleset({ ...raw, gemLimits: [{ from, cooldownWeeks: 1, requireTwo }] }) });
  expect(price('c', options(false)).lines.map(l => l.winners)).toEqual([['c'], ['a'], ['a']]);
  expect(price('a', options(true)).lines.map(l => l.winners)).toEqual([[], ['a'], ['a']]);
  const recorded = { 'chess-level': { contest: 'activity-contest:chess-level', winners: ['b'] } };
  expect(price('b', { ...options(true), decided: recorded }).lines[0].winners).toEqual(['b']);
  for (const cooldownWeeks of [-1, 1.5, 5]) expect(() => validateRuleset({ ...raw, gemLimits: [{ from, cooldownWeeks }] })).toThrow();
});

it('retains the Silver winner when the next eligible learner takes the Gem', () => {
  const ruleset = validateRuleset({ awardsFrom: from, weeklyGoldFrom: from, gemLimits: [{ from, cooldownWeeks: 1 }],
    rules: [{ id: 'most', kind: 'ring-contest', tie: { gems: 'split' }, reward: { silver: 5, gems: 1 },
      award: { category: 'most' }, effective: { from } }] });
  const state = { ruleset, contestClosed: true, graceOver: { rings: true },
    previousWins: new Map([['ring-contest', new Set(['a'])]]),
    standings: [{ learnerId: 'a', rings: 420 }, { learnerId: 'b', rings: 300 }] };
  expect(price('a', state).lines[0]).toMatchObject({ winners: ['b'], silverWinners: ['a'], amount: { silver: 5, gems: 0 } });
  expect(price('b', state).lines[0]).toMatchObject({ amount: { silver: 0, gems: 1 }, prize: { name: 'Diamond', gold: 6 } });
});

it('uses dated prices and contest weights without giving a contest two Gems', () => {
  const chess = 'activity-contest:chess-level';
  const ids = [chess, 'ring-contest', 'activity-contest:race'];
  const draw = { ...defaultDraw, rotate: false, pearlGold: 2, gold: { ...defaultDraw.gold, Diamond: 8 },
    weights: { [chess]: { Diamond: 99999 } } };
  const doc = validateRuleset({ ...raw, weeklyGoldFrom: from, gemLimits: [{ from, draw }] });
  const selected = gemPrizes(from, ids, doc.gemLimits[0].draw);
  expect(selected.size).toBe(3);
  expect(selected.get(chess)).toMatchObject({ gold: 8, name: 'Diamond' });
  expect(gemPrizes('2027-01-04', ids, draw)).toEqual(selected);
  for (const invalid of [{ pearlGold: -1 }, { weights: { [chess]: { Diamond: 0 } } }, { cycle: ['Diamond'] }]) {
    expect(() => validateRuleset({ ...doc, gemLimits: [{ from, draw: { ...draw, ...invalid } }] })).toThrow();
  }
});

it('respects disabled competitors without a cooldown and counts wins consistently across learner views', () => {
  const users = { a: { rules: { 'chess-level': { disabled: true } } } };
  const unlimited = validateRuleset({ ...raw, gemLimits: [], users });
  expect(price('b', { ruleset: unlimited }).lines[0].winners).toEqual(['b']);
  const limited = validateRuleset({ ...raw, users });
  const standings = { ...contests, 'checkers-level': contest(5, 10, 3) };
  for (const id of ['a', 'b', 'c']) {
    expect(price(id, { ruleset: limited, contests: standings }).lines[1].winners).toEqual(['a']);
  }
});

const chessId = 'activity-contest:chess-level';
function sample(draw = {}) {
  const policy = { from, maxPerUser: 2, cooldownWeeks: 1, requireTwo: false,
    draw: { ...defaultDraw, slots: 9, guaranteed: [chessId], ...draw } };
  return { week: from, eligibility: policy, rules: validateRuleset({
    awardsFrom: from, weeklyGoldFrom: from, rules: defaultGemRules(from), gemLimits: [policy],
  }) };
}

it('Limit awards without multiplying prizes', () => {
  const terms = sample();
  const draw = weeklyDraw(terms, 42);
  expect(draw).toHaveLength(9);
  expect(new Set(draw.map(c => c.id)).size).toBe(9);
  expect(draw[0].id).toBe(chessId);
  const scores = Object.fromEntries(draw.map(({ id }, index) => [id,
    [...'abcd'].map((learnerId, i) => ({ learnerId, score: index === 0 && i === 1 ? 4 : 4 - i }))]));
  const results = awardContests(draw, scores, new Map(), terms.eligibility);
  const shared = results[0];
  expect(results.filter(r => r.holderIds.length).length).toBeLessThanOrEqual(8);
  expect(shared.holderIds.sort()).toEqual(['a','b']);
  expect(results.map(r => r.holderIds)).toEqual([['a','b'], ['a'], ['b'], ['c'], ['c'], ['d'], ['d'], [], []]);
  expect(results.at(-1)).toMatchObject({ status: 'unclaimed', leaderIds: ['a'] });
  const boosted = weeklyDraw(sample({ weights: { [chessId]: { Diamond: 1000000 } } }), 42);
  expect(boosted.map(c => c.id)).toEqual(draw.map(c => c.id));
  expect(boosted[0].prize.name).toBe('Diamond');
  expect(draw[0].prize.name).not.toBe('Diamond');
});

it('handles zero slots, excluded activities and an exhausted pool without redrawing', () => {
  expect(weeklyDraw(sample({ slots: 0, guaranteed: [] }))).toEqual([]);
  const draw = weeklyDraw(sample({ slots: 18, activityWeights: { 'ring-contest': 0 } }));
  expect(draw).toHaveLength(12);
  expect(draw.some(c => c.id === 'ring-contest')).toBe(false);
  for (const invalid of [{ slots: -1 }, { slots: 1.2 }, { slots: 0 }, { guaranteed: [chessId, chessId] },
    { activityWeights: { [chessId]: -1 } }]) expect(() => sample(invalid)).toThrow();
});

it('allocates by draw order, keeps undrawn Silver and resolves secondary scores only for Gems', () => {
  const ruleset = sample({ slots: 3, guaranteed: ['activity-contest:race', chessId, 'activity-contest:checkers-level'] }).rules;
  const state = { ruleset, contestClosed: true, graceOver: { school: true, rings: true },
    standings: [{ learnerId: 'a', rings: 50 }],
    contests: { ...contests, 'chess-level': { closed: true, standings: [
      { learnerId: 'a', score: 8, tieBreak: 2 }, { learnerId: 'b', score: 8, tieBreak: 1 },
    ] } } };
  const learner = price('a', state);
  expect(learner.lines.find(l => l.kind === 'ring-contest')).toMatchObject({ amount: { silver: 5, gems: 0 } });
  const { gems } = weeklyRewards({ roster: { learners: [learner] }, ruleset, wallets: {} });
  expect(Object.fromEntries(gems.map(g => [g.id, g.holders]))).toEqual({
    'gem-cycle-race': ['a'], 'gem-chess': ['a'], 'gem-checkers': ['b'],
  });
});

it('omits undrawn Gem-only decisions and leaves omitted Silver rankings intact', () => {
  const ruleset = sample({ slots: 0, guaranteed: [] }).rules;
  const { lines } = price('a', { ruleset, contestClosed: true, graceOver: { school: true, rings: true },
    standings: [{ learnerId: 'a', rings: 40 }] });
  expect(lines.find(l => l.ruleId === 'gem-most-rings')).toMatchObject({ winners: ['a'], amount: { silver: 5, gems: 0 } });
  expect(lines.some(l => l.ruleId === 'gem-chess' && l.winners?.length)).toBe(false);
});

it('gives a heavily weighted activity the only slot and keeps the same contest through a rule rename', () => {
  const terms = sample({ slots: 1, guaranteed: [], activityWeights: { [chessId]: 1000000 } });
  const draw = weeklyDraw(terms, 42);
  expect(draw.map(c => c.id)).toEqual([chessId]);
  terms.rules.rules.find(rule => rule.id === 'gem-chess').id = 'renamed-chess';
  expect(weeklyDraw({ ...terms, draw })).toEqual([{ ...draw[0], ruleId: 'renamed-chess' }]);
});

it('uses different reproducible draws for different text seeds', () => {
  const terms = sample();
  expect(weeklyDraw(terms, 'sample:week1')).toEqual(weeklyDraw(terms, 'sample:week1'));
  expect(weeklyDraw(terms, 'sample:week2')).not.toEqual(weeklyDraw(terms, 'sample:week1'));
});

it('keeps raw Silver ties on replay when secondary scores are no longer available', () => {
  const rules = sample({ slots: 1, guaranteed: ['ring-contest'] }).rules;
  const ruleset = { ...rules, gemLimits: [{ from, draw: rules.gemLimits[0].draw }] };
  const decided = { 'gem-most-rings': { contest: 'ring-contest', winners: ['a'], silverWinners: ['a', 'b'] } };
  const replay = price('b', { ruleset, decided, contestClosed: true });
  expect(replay.lines[0]).toMatchObject({ winners: ['a'], amount: { silver: 5, gems: 0 } });
});
