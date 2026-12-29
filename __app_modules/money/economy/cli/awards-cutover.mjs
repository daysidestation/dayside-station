import { validateRuleset } from '../server/domain/earnings/ruleset.mjs';

import { defaultGemRules } from '../portable/gemRegistry.mjs';

const goals = [
  ['green-week', 'Green every school day', 'week-met', null, 'school', { silver: 5 }],
  ['debrief', 'Debrief every school day', 'debrief-week', null, 'school', { silver: 5 }],
  ['ring-days', '100 rings on 5 days', 'ring-days', null, 'fitness', { days: 5, min: 100 }],
  ['piano-practice', 'Practice piano on 4 days', 'activity-days', 'piano-practice', 'music', { days: 4 }],
  ['flashcards', 'Flashcards on 4 days', 'activity-days', 'card-goal', 'school', { days: 4 }],
  ['story-time', 'Story time on 4 days', 'activity-days', 'story-read', 'school', { days: 4 }],
  ['books', 'Finish a book', 'milestone', 'book-finished', 'school'],
  ['new-words', 'Master new words', 'milestone', 'cards-mastered', 'school'],
  ['explorer', 'Play 4 different games', 'activity-variety', 'game-variety', 'games', { count: 4 }],
  ['whole-piece', 'Play a whole piece', 'milestone', 'piano-whole-piece', 'music'],
];

export function awardCutover(input, from) {
  const current = validateRuleset(input);
  if (current.awardsFrom || Object.keys(current.users).length) throw Error('Review existing awards or overrides before migration');
  const to = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  const rules = [];
  for (const rule of current.rules) {
    if (!rule.reward.gems || rule.effective?.to < from) {
      rules.push(rule);
      continue;
    }
    rules.push({ ...rule, effective: { ...rule.effective, to } });
    // Retain capped trophy evidence without minting any currency.
    if (rule.kind === 'milestone' && !goals.some(g => g[3] === rule.match.activity)) {
      rules.push({ ...rule, id: 'trophy-' + rule.id, effective: { from }, reward: { silver: 0, gems: 0 } });
    }
  }
  rules.push(...defaultGemRules(from));
  for (const [category, label, kind, activity, group, { silver = 0, ...criteria } = {}] of goals) {
    rules.push({
      id: 'pearl-' + category, label, kind, match: activity ? { activity } : {},
      gem: { category, label, group }, effective: { from }, reward: { silver, gems: 0, pearls: 1 },
      ...(kind === 'milestone' ? { cap: { count: 1 } } : criteria),
    });
  }
  return validateRuleset({ ...current, awardsFrom: from, rules });
}
