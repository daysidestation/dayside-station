import { expect, it } from 'vitest';
import { contestHighlights, goalHighlights, groupByArea } from './rewardHighlights.mjs';

it('puts the goals nearest to done first and the ones with nothing to do last', () => {
  const goals = [['none', 'pending', 0, 0], ['new', 'pending', 0, 4], ['far', 'pending', 1, 5], ['near', 'pending', 4, 5],
    ['done', 'earned', 1, 1], ['new2', 'none', 0, 1], ['lost', 'indeterminate', null, 4]]
    .map(([ruleId, state, progress, target]) => ({ ruleId, state, progress, target }));
  expect(goalHighlights(goals, 9).map(g => g.ruleId)).toEqual(['near', 'far', 'done', 'new', 'new2', 'none', 'lost']);
  expect(goalHighlights(goals, 2)).toHaveLength(2);
});

it('puts the learner’s own contests first, then led ones, then open ones', () => {
  const contests = [['open', 'pending', [], []], ['theirs', 'pending', [], ['b']], ['void', 'unknown', [], ['a']],
    ['mine', 'pending', [], ['a', 'b']], ['won', 'won', ['a'], []], ['lost', 'won', ['b'], ['a']]]
    .map(([contestId, status, holderIds, contenderIds]) => ({ contestId, status, holderIds, contenderIds }));
  expect(contestHighlights(contests, 'a', 9).map(c => c.contestId)).toEqual(['mine', 'won', 'theirs', 'lost', 'open', 'void']);
});

it('groups by the home area, school first, and leaves out an empty one', () => {
  const rows = [['rings', ['fitness']], ['chess', ['piano', 'arcade', 'school']], ['glider', ['fitness', 'arcade', 'school']]]
    .map(([id, contexts]) => ({ id, contexts }));
  expect(groupByArea(rows).map(g => [g.area, g.rows.map(r => r.id)])).toEqual([['piano', ['chess']], ['fitness', ['rings', 'glider']]]);
  expect(groupByArea([{ id: 'new', contexts: ['garden'] }, { id: 'old' }]).map(g => g.area)).toEqual(['school', 'garden']);
});
