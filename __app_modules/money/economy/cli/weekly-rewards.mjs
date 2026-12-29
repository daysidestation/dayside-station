import { validateRuleset } from '../server/domain/earnings/ruleset.mjs';
import { defaultDraw } from '../portable/gemPrizes.mjs';
import { schoolActivities, dailySilver } from '../portable/schoolRewards.mjs';

// Migrate the existing awards household once, before any payouts for 'from'.
// Keep all older effective periods and their original rule IDs.
export function weeklyCutover(input, from) {
  const monday = new Date(from);
  if (monday.getUTCDay() !== 1 || monday.toISOString().slice(0, 10) !== from) throw Error('Start on a Monday');
  const previous = validateRuleset(input);
  if (!previous.awardsFrom || previous.weeklyGoldFrom || previous.gemLimits?.length || Object.keys(previous.users).length) {
    throw Error('Review the current award schedule and overrides before migration');
  }
  const to = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  const replace = new Set(['korean-daily', 'piano-daily', 'reading-daily', ...Object.keys(dailySilver)]);
  const rules = previous.rules.flatMap(rule => {
    if (!replace.delete(rule.id)) return [rule];
    if (rule.effective?.to || rule.effective?.from > from) throw Error('Review scheduled rule ' + rule.id);
    const pending = rule.effective?.from === from;
    const rows = pending ? [] : [{ ...rule, effective: { ...rule.effective, to } }];
    const silver = dailySilver[rule.id];
    if (silver) rows.push({ ...rule, id: pending ? rule.id : rule.id + '-' + from,
      effective: { from }, reward: { ...rule.reward, silver } });
    return rows;
  });
  if (replace.size) throw Error('Missing previous rules ' + [...replace].join(', '));
  return validateRuleset({ ...previous, rules: [...rules, ...schoolActivities(from)], weeklyGoldFrom: from,
    gemLimits: [{ from, maxPerUser: null, cooldownWeeks: 1, requireTwo: false, draw: defaultDraw }] });
}
