import { expect, it } from 'vitest';
import * as earnings from './index.mjs';
import { rewardDetails, weeklyRewards } from './rewards.mjs';
import * as schoolRewards from '../../../portable/schoolRewards.mjs';
import { createPianoAchievementProvider } from '../../../../../learning/piano/server/application/PianoAchievementProvider.mjs';

const week = '2026-12-28';
const dates = [week, '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
const school = { from: week, to: '2027-01-03' };
const rules = earnings.validateRuleset({ ...earnings.DEFAULT_RULESET, revision: 18,
  users: { a: { rules: { 'pearl-piano-practice': { reward: { pearls: 0.5 } } } } } });
const terms = { week, rules };
const completed = { day: week, state: 'completed', timeliness: 'on-time', substantive: true, teachable: true };
const hits = [{ day: week, key: 'one' }, { day: week, key: 'one' }];
const achievements = {
  days: { 'piano-practice': dates.slice(0, 4), 'card-goal': dates, 'story-read': dates },
  milestones: { 'book-finished': hits, 'cards-mastered': hits, 'piano-whole-piece': hits, 'piano-rung': hits },
  played: ['one', 'two', 'three', 'four', 'four'].map(game => ({ game, day: week })),
};
const facts = {
  achievements, week: { weekId: week, state: 'met', open: false },
  days: dates.map(day => ({ day, state: 'met' })), debriefs: dates.map(day => ({ ...completed, day })),
  rings: 500, ringDays: dates.map(day => ({ day, rings: 100 })),
};
const evaluate = (data, ruleset = rules) => earnings.evaluateEarnings({ ruleset, learnerId: 'a',
  facts: data, windows: { school }, today: '2027-01-04' });
const goals = (data, config = terms) => earnings.evaluateGoals(config, 'a', { facts: data, today: '2027-01-04' });
const find = (rows, id) => rows.find(row => row.ruleId === 'pearl-' + id);

async function certificates() {
  const entries = ['bronze', 'silver', 'gold', 'gold', 'bronze'].map((metal, i) => ({
    scoreId: 'piece', unitId: 'bar-' + i, metal, at: week + 'T12:00:00Z',
  }));
  const provider = createPianoAchievementProvider({ medallionLog: { readForWeek: () => ({
    entries: [...entries, entries[0], { ...entries[1], unitId: 'old', at: '2026-12-27T12:00:00Z' }],
  }) } });
  return provider.week({ learnerIds: ['a'], week: school, schoolMs: { toMs: Date.parse(school.to) },
    studyDay: ms => new Date(ms).toISOString().slice(0, 10) });
}

it('Separate progress from payouts', async () => {
  const practice = find(goals({ achievements: { days: { 'piano-practice': [...dates.slice(0, 3), week, '2027-01-04'] } } }), 'piano-practice');
  const qualified = find(goals(facts), 'piano-practice');
  const debrief = evaluate({ debriefs: [completed, completed, { day: dates[1], state: 'open' }] }).totals;
  const source = await certificates();
  const newCertificates = find(goals({ achievements: source.learners.a }, { ...terms, preview: { certifications: true } }), 'certifications');
  expect(practice).toMatchObject({ progress: 3, target: 4, awardedAmount: 0 });
  expect(qualified.awardedAmount).toBe(0.5);
  expect(debrief.silver).toBe(5);
  expect(newCertificates.awardedAmount).toBe(1);
});

it('projects each of the ten goals from the same earned lines as the board', () => {
  const rows = goals(facts);
  expect(rows).toHaveLength(10);
  for (const [id, context, target, unit] of [
    ['green-week', 'school', 5, 'days'], ['debrief', 'school', 5, 'days'], ['ring-days', 'fitness', 5, 'days'],
    ['piano-practice', 'music', 4, 'days'], ['flashcards', 'school', 4, 'days'], ['story-time', 'school', 4, 'days'],
    ['books', 'school', 1, 'milestones'], ['new-words', 'school', 1, 'milestones'],
    ['explorer', 'games', 4, 'games'], ['whole-piece', 'music', 1, 'milestones'],
  ]) {
    const goal = find(rows, id);
    expect(goal).toMatchObject({ progress: target, target, unit, contexts: [context], awardedAmount: id === 'piano-practice' ? 0.5 : 1 });
    expect(new Set(goal.evidenceRefs).size).toBeGreaterThanOrEqual(target);
  }
  const learner = evaluate(facts);
  const board = weeklyRewards({ roster: { learners: [learner] }, ruleset: rules, wallets: {} }).personal.a;
  expect(board.pearls).toBe(9.5);
  expect(board.trophies).toHaveLength(1);
  expect(board.goals.find(g => g.id === 'pearl-piano-practice')).toMatchObject({ progress: { have: 4, need: 4 }, target: 0.5, amount: 0.5 });
});

it('keeps certification contests intact and opts into a configurable weekly threshold only explicitly', async () => {
  const source = await certificates();
  expect(source.contests['medallions-bronze'].standings[0].score).toBe(2);
  const data = { achievements: source.learners.a };
  expect(evaluate(data).totals.pearls).toBe(0);
  const rule = schoolRewards.certificationGoal(week);
  const configured = count => earnings.validateRuleset({ ...rules, rules: [...rules.rules, { ...rule, count }] });
  expect(find(evaluate(data, configured(6)).lines, 'certifications')).toMatchObject({ progress: { have: 5, need: 6 }, amount: { pearls: 0 } });
  expect(evaluate(data, configured(2)).totals.pearls).toBe(1);
  expect(find(evaluate({}, configured(5)).lines, 'certifications').status).toBe('indeterminate');
  expect(find(goals(data, { week, rules: configured(5) }), 'certifications').evidenceRefs).toHaveLength(5);
});

it('deduplicates daily evidence, preserves makeup and weekly prices and excludes already paid sheet quotes', () => {
  const unit = { day: week, subject: 'math', unitId: 'a1', result: 'passed' };
  const day = { day: week, state: 'met', timeliness: 'makeup' };
  const section = { day: week, state: 'served' };
  const out = evaluate({ week: facts.week, days: [day, day], debriefs: [completed, completed],
    units: [unit, { ...unit, day: dates[1] }], sectionDays: [
      { ...section, subject: 'math' }, { ...section, subject: 'language', programsDone: ['read', 'read'] },
      { ...section, subject: 'scripture', programsDone: ['gratitude'] }, { ...section, subject: 'science' },
    ] });
  expect(Object.fromEntries(out.lines.map(l => [l.ruleId, l.amount.silver]))).toMatchObject({
    'worksheet-done': 1, 'activity-math': 0, 'activity-language': 2, 'activity-science': 1, 'activity-scripture': 1,
    'green-day': 3, 'debrief-completed': 3, 'debrief-substantive': 1, 'debrief-teachable': 1,
    'scripture-week': 5, 'pearl-green-week': 10, 'pearl-debrief': 5,
  });
  const preview = { ...out, today: dates[2], evidence: { school: 'ok' } };
  expect(earnings.sheetReward({ week: preview, unit, mode: 'live' })).toBeNull();
});

it('does not turn empty school weeks or duplicate workouts into awards', () => {
  const rows = goals({ week: { ...facts.week, excusedDays: dates }, rings: 500,
    ringDays: [...facts.ringDays.slice(0, 4), facts.ringDays[0]] });
  for (const id of ['green-week', 'debrief']) expect(find(rows, id)).toMatchObject({ progress: 0, target: 0, awardedAmount: 0 });
  expect(find(rows, 'ring-days')).toMatchObject({ progress: 4, awardedAmount: 0 });
  for (const [rings, silver] of [[99, 0], [100, 1], [249, 2], [250, 4], [500, 10], [1000, 20]]) {
    expect(evaluate({ rings }).totals.silver).toBe(silver);
  }
});

it('isolates source IDs by learner, rule and week, including reused IDs on dated retries', () => {
  const old = { day: '2026-12-27', key: 'old' };
  const other = { day: week, learnerId: 'b', key: 'other' };
  const rows = goals({ achievements: { milestones: { 'book-finished': [old, other] } } });
  expect(find(rows, 'books')).toMatchObject({ awardedAmount: 0, evidenceRefs: [] });
  const section = { day: week, subject: 'math', state: 'served' };
  const rs = earnings.validateRuleset({ rules: [{ kind: 'section-day', id: 'math', match: { subject: 'math' }, reward: 1 }] });
  expect(evaluate({ sectionDays: [section, section] }, rs).totals.silver).toBe(1);
  const a = find(goals(facts), 'books').evidenceRefs;
  const b = find(earnings.evaluateGoals(terms, 'b', { facts }), 'books').evidenceRefs;
  expect(a).not.toEqual(b);
  expect(a).not.toEqual(find(goals(facts), 'new-words').evidenceRefs);
});

it('rejects overlapping certification payouts under different rule and category IDs', () => {
  const first = schoolRewards.certificationGoal(week);
  const second = { ...first, id: 'certs-again', award: { category: 'another' } };
  expect(() => earnings.validateRuleset({ ...rules, rules: [first, second], users: {} })).toThrow(/certifications/);
});

it.each([
  ['another week', { weekId: '2026-12-21' }],
  ['another learner', { learnerId: 'b' }],
])('ignores a closed verdict from %s before settling weekly goals', (_, mismatch) => {
  const result = earnings.evaluateEarnings({
    ruleset: rules, learnerId: 'a', windows: { school }, today: dates[1],
    facts: { week: { ...facts.week, ...mismatch }, days: [facts.days[0]],
      sectionDays: [{ day: week, subject: 'scripture', state: 'served' }] },
  });
  expect(find(result.lines, 'green-week')).toMatchObject({
    status: 'indeterminate', amount: { silver: 0, pearls: 0 }, evidence: [],
  });
  expect(result.lines.find(line => line.ruleId === 'scripture-week').status).toBe('pending');
});

it('replaces the served fallback and stale makeup penalty with the corrected program snapshot', () => {
  const section = { day: week, subject: 'language', state: 'served' };
  const result = evaluate({ sectionDays: [
    { ...section, timeliness: 'makeup' },
    { ...section, subject: 'math' },
    { ...section, timeliness: 'on-time', programsDone: ['read'] },
  ] }, earnings.validateRuleset({ ...rules, makeup: { silver: 1 } }));
  expect(result.lines.find(line => line.ruleId === 'activity-language')).toMatchObject({
    count: 1, amount: { silver: 2 }, evidence: [{ program: 'read' }],
  });
  expect(result.totals.silver).toBe(3);
});

it('lists the rings of every day behind a ring goal, short days too', () => {
  const ringDays = [{ day: week, rings: 549 }, { day: dates[1], rings: 62 }];
  const board = evaluate({ rings: 611, ringDays });
  const rows = rewardDetails({ week, rewards: { gems: [] } }, { learners: [{ learnerId: 'a', lines: board.lines }] }, rules).goals.get('a');
  expect(find(rows, 'ring-days').days).toEqual([
    { day: week, rings: 549, met: true }, { day: dates[1], rings: 62, met: false }]);
  expect(find(rows, 'piano-practice').days).toBeUndefined();
});
