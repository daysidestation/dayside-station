import { expect, it } from 'vitest';
import { validateRuleset } from './ruleset.mjs';
import { evaluateEarnings } from './evaluate.mjs';

const from = '2026-12-28';
const raw = { awardsFrom: from, gemLimits: [{ from, maxPerUser: 1 }, { from: '2027-01-04', maxPerUser: null }],
  rules: ['chess-level', 'checkers-level', 'race'].map(id => ({
    id, label: id, kind: 'activity-contest', match: { activity: id }, gem: { category: id },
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
