import { expect, it } from 'vitest';
import { awardCutover } from './awards-cutover.mjs';
import { gemRegistry, scheduleGems } from '../portable/gemRegistry.mjs';
import { validateRuleset } from '../server/domain/earnings/ruleset.mjs';
import { EarnRulesService } from '../server/application/EarnRulesService.mjs';

const start = '2026-12-28';
const date = '2027-01-04';
const doc = awardCutover({ rules: [
  { id: 'ride', label: 'Ride', kind: 'ring-contest', reward: { silver: 5, gems: 1 } },
  { id: 'best', label: 'Best', kind: 'milestone', match: { activity: 'race-pb' }, reward: { gems: 1 } },
] }, start);
it('ends old awards before 13 contest prizes, 10 goals and evidence-only trophies', () => {
  expect(doc.rules[0].effective.to).toBe('2026-12-27');
  expect(doc.rules.filter(r => r.reward.pearls)).toHaveLength(10);
  expect(doc.rules.find(r => r.id === 'trophy-best').reward.gems).toBe(0);
  expect(gemRegistry(doc, start).filter(row => row.enabled)).toHaveLength(13);
  expect(() => awardCutover(doc, start)).toThrow();
});
it('leaves silver and history intact when changing the next week twice', () => {
  const changed = validateRuleset({ ...doc, ...scheduleGems(doc, date, { rings: false }) });
  expect(gemRegistry(changed, start)[0].enabled).toBe(true);
  expect(gemRegistry(changed, date)[0].rule.reward).toMatchObject({ gems: 0, silver: 5 });
  const restored = validateRuleset({ ...changed, ...scheduleGems(changed, date, { rings: true }) });
  expect(restored.rules.length).toBe(changed.rules.length);
  expect(gemRegistry(restored, date)[0].enabled).toBe(true);
});
it('rejects a stale selection before writing', async () => {
  const service = new EarnRulesService({ store: { read: async () => doc }, clock: () => new Date() });
  await expect(service.replace({ actorId: 'parent', doc: { baseRevision: 99 } })).rejects.toThrow(/Reload/);
});
