import { it, expect } from 'vitest';
import { exerciseTimeline } from './exerciseTimeline.mjs';

it('combines sessions, prefers canonical dates, and counts an imported activity only once', () => {
  const t = exerciseTimeline({
    'Thu Sep 15 2011 17:00:00 GMT-0700 (Pacific Daylight Time)': [{ id: 1, minutes: 25 }],
    'Fri Dec 25 2026 16:00:00 GMT-0800 (Pacific Standard Time)': [{ id: 2, minutes: 40 }],
    '2026-12-26': [{ id: '2', minutes: 20 }, { id: 3, minutes: 15 }],
    '2026-12-27': [{ id: 4, minutes: 123 }],
  }, '2026-12-26');
  expect(t.first).toBe('2011-09-16');
  expect(t.archive[0]).toMatchObject({ days: 1, total: 25 });
  expect(t.archive[1].mean).toBeNull();
  expect(t.recent).toHaveLength(90);
  expect(t.recent.at(-1)).toEqual({ date: t.through, minutes: 35 });
});

it('normalizes weekly totals to minutes per calendar day and keeps gaps', () => {
  const t = exerciseTimeline({ '2026-09-21': [{ minutes: 70 }] }, '2026-12-26');
  expect(t.archive.at(-1)).toMatchObject({ unit: 'week', days: 1, mean: 10, total: 70 });
  expect(t.recent[0]).toEqual({ date: '2026-09-28', minutes: null });
});
