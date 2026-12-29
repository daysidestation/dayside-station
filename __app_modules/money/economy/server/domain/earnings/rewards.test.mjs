import { describe, expect, it } from 'vitest';
import { weeklyRewards, weeklyMedallions } from './rewards.mjs';

const race = { kind: 'activity-contest', ruleId: 'race', label: 'Race', priced: { reward: { gems: 1 } }, status: 'earned', winners: ['a', 'b'] };
const pearl = { kind: 'week-met', ruleId: 'read', label: 'Read', priced: { reward: { pearls: 0.25 } }, status: 'earned', amount: { pearls: 0.25 } };
const milestone = { kind: 'milestone', ruleId: 'best', match: { activity: 'race-pb' }, label: 'Best', status: 'earned',
  evidence: [{ key: 'best-1', state: 'paid', label: 'First ride', day: '2026-12-28' }, { key: 'best-2', state: 'over-cap' }] };
function project(lines, awardWeek = true) {
  const learners = ['a', 'b'].map(learnerId => ({ learnerId, awardWeek, lines, totals: { silver: 7 }, work: { medallions: { bronze: 2, silver: 1, gold: 0 } } }));
  return weeklyRewards({ roster: { learners }, board: { categories: [], cells: {} }, lifetime: { a: { gold: 3.7 } } });
}

describe('weekly rewards', () => {
  it('counts a tied contest once, preserves a fractional goal, and deduplicates dated milestones', () => {
    const result = project([race, pearl, milestone, milestone]);
    expect(result.gems).toHaveLength(1);
    expect(result.gems[0]).toMatchObject({ state: 'won', holders: ['a', 'b'] });
    expect(result.personal.a).toMatchObject({ silver: 7, gold: 3.7, gems: ['race'], pearls: 0.25,
      medallions: { bronze: 2, silver: 1, gold: 0 }, trophies: [{ category: 'Best', label: 'First ride', day: '2026-12-28' }] });
    expect(result.personal.b.gold).toBeNull();
    expect(result.personal.b.gems).toEqual(['race']);
  });
  it('never credits an open contest, disabled rule, or unreadable evidence', () => {
    const result = project([{ ...race, status: 'pending' }, { ...pearl, status: 'disabled' }, { ...milestone, status: 'indeterminate' }]);
    expect(result.gems[0].state).toBe('leading');
    expect(result.personal.a).toMatchObject({ gems: [], goals: [], trophies: [], trophyUnavailable: true });
    expect(project([race, { ...race, status: 'indeterminate' }]).gems[0]).toMatchObject({ state: 'unknown', holders: [], standings: [] });
  });
  it('retains old weeks and distinguishes weekly standards from milestones with pearl rewards', () => {
    const old = project([{ ...pearl, amount: { gems: 1 }, priced: { reward: { gems: 1 } } }], false);
    expect(old.legacy).toBe(true);
    expect(old.personal.a.pearls).toBe(0);
    expect(project([{ ...milestone, priced: pearl.priced, amount: pearl.amount }]).personal.a).toMatchObject({ trophies: [], pearls: 0.25 });
  });
  it('uses the selected learner’s certification counts, including real zeroes', () => {
    const contests = { 'medallions-bronze': { standings: [{ learnerId: 'b', score: 8 }, { learnerId: 'a', score: 0 }] } };
    expect(weeklyMedallions(contests, 'a')).toEqual({ bronze: 0, silver: null, gold: null });
  });
});
