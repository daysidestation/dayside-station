import { expect, it } from 'vitest';
import { weeklyCutover } from './weekly-rewards.mjs';

it('preserves past school prices and starts the draw and new activities on Monday exactly once', () => {
  const from = '2026-12-28';
  const previous = { revision: 17, currency: 'silver', awardsFrom: from, rules: [
    ...['korean', 'piano', 'reading'].map(subject => ({
      id: subject + '-daily', label: subject, kind: 'section-day', match: { subject }, reward: 1,
    })),
    { id: 'green-day', label: 'Green day', kind: 'day-met', reward: 1 },
    { id: 'debrief-done', label: 'Debrief', kind: 'debrief-day', match: { criterion: 'completed' }, reward: 1 },
    { id: 'pearl-green-week', label: 'Green week', kind: 'week-met', effective: { from },
      award: { category: 'green-week', group: 'school', label: 'Green week' }, reward: { silver: 5, pearls: 1 } },
  ] };
  const next = weeklyCutover(previous, from);
  expect(next.weeklyGoldFrom).toBe(from);
  expect(next.gemLimits[0].cooldownWeeks).toBe(1);
  expect(next.rules.filter(r => r.kind === 'school-activity')).toHaveLength(8);
  expect(next.rules.find(r => r.id === 'green-day')).toMatchObject({ effective: { to: '2026-12-27' }, reward: { silver: 1 } });
  expect(next.rules.find(r => r.id === 'pearl-green-week').reward).toMatchObject({ silver: 10, pearls: 1 });
  expect(() => weeklyCutover(next, from)).toThrow(/Review/);
  expect(() => weeklyCutover(previous, '2026-12-29')).toThrow(/Monday/);
});
