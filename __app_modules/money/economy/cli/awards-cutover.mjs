import { goals } from '../portable/schoolRewards.mjs';
import { validateRuleset } from '../server/domain/earnings/ruleset.mjs';

import { defaultGemRules } from '../portable/gemRegistry.mjs';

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
      award: { category, label, group }, effective: { from }, reward: { silver, gems: 0, pearls: 1 },
      ...(kind === 'milestone' ? { cap: { count: 1 } } : criteria),
    });
  }
  return validateRuleset({ ...current, awardsFrom: from, rules });
}
