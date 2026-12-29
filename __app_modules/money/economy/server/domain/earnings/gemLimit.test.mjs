import { expect, it } from 'vitest';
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

it('uses dated prices and contest weights without giving a contest two Gems', async () => {
  const { defaultDraw, gemPrizes } = await import('../../../portable/gemPrizes.mjs');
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
