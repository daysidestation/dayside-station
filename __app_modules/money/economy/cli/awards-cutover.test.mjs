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
it('ends old awards before 14 contest prizes, 10 goals and evidence-only trophies', () => {
  expect(doc.rules[0].effective.to).toBe('2026-12-27');
  expect(doc.rules.filter(r => r.reward.pearls)).toHaveLength(10);
  expect(doc.rules.find(r => r.id === 'trophy-best').reward.gems).toBe(0);
  expect(gemRegistry(doc, start).filter(row => row.enabled)).toHaveLength(14);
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

it('restores the last enabled contest sign-off after a parent pauses the Gem', () => {
  const toggle = (input, week, on) => validateRuleset({ ...input, ...scheduleGems(input, week, { 'reflex-streak': on }) });
  const paused = toggle(doc, date, false);
  const next = '2027-01-11';
  const restored = toggle(paused, next, true);
  const contest = (input, week) => gemRegistry(input, week).find(row => row.key === 'reflex-streak').rule;
  expect(contest(restored, date).requiresApproval).toBeUndefined();
  expect(contest(restored, next).requiresApproval).toBe(true);
  const optional = structuredClone(doc);
  delete contest(optional, start).requiresApproval;
  expect(contest(toggle(toggle(optional, date, false), next, true), next).requiresApproval).toBeUndefined();
});

it('adds Tetris to an existing household only from the Monday selected by the parent', () => {
  const older = { ...doc, rules: doc.rules.filter(r => r.match?.activity !== 'tetris-score') };
  const scheduled = validateRuleset({ ...older, ...scheduleGems(older, date, { 'tetris-score': true }) });
  const tetris = week => gemRegistry(scheduled, week).find(row => row.key === 'tetris-score');
  expect(tetris(start).enabled).toBe(false);
  expect(tetris(date).rule.reward.gems).toBe(1);
  expect(tetris('2027-01-11').enabled).toBe(true);
});

it('preserves signed and unsigned parent choices across a gap with no active rule', () => {
  const ended = structuredClone(doc);
  const selected = ['reflex-streak', 'tetris-score'];
  for (const rule of ended.rules.filter(r => selected.includes(r.match?.activity))) {
    rule.effective.to = '2027-01-03';
    if (rule.match.activity === 'tetris-score') rule.requiresApproval = true;
    else delete rule.requiresApproval;
  }
  const prior = validateRuleset(ended);
  const week = '2027-01-11';
  const patch = scheduleGems(prior, week, { 'tetris-score': true, 'reflex-streak': true });
  const rows = gemRegistry(validateRuleset({ ...prior, ...patch }), week);
  expect(rows.find(r => r.key === 'tetris-score').rule.requiresApproval).toBe(true);
  expect(rows.find(r => r.key === 'reflex-streak').rule.requiresApproval).toBeUndefined();
});
