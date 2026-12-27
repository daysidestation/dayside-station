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

it('uses logged daily totals for quartiles and keeps absent metrics distinct from zero', () => {
  const source = {
    '2026-09-21': [{ minutes: 20 }, { minutes: 10 }],
    '2026-09-22': [{ minutes: 60 }],
    '2026-09-24': [{ minutes: 15 }],
    '2026-12-25': [{ minutes: 5, calories: 50, distance: 1609.344, suffer_score: 0 }, { minutes: 3, calories: 20 }],
    '2026-12-26': [{ minutes: 1 }],
  };
  const series = metric => exerciseTimeline(source, '2026-12-26', metric);
  expect(series('minutes').archive.at(-1)).toMatchObject({ low: 15, q1: 22.5, median: 30, q3: 45, high: 60, days: 3 });
  expect(series('miles').recent.at(-2).miles).toBe(1);
  expect(series('calories').recent.at(-2).calories).toBe(70);
  expect(series('effort').recent.slice(-2).map(day => day.effort)).toEqual([0, null]);
});

it('pools measured pulse by workout duration and never fabricates missing ranges', () => {
  const timeline = exerciseTimeline({
    '2020-01-01': [{ minutes: 15, avgHeartrate: 111, maxHeartrate: 156 }],
    '2026-12-26': [{ minutes: 30, pulse: { mean: 120, low: 80, high: 150, sd: 10 } },
      { minutes: 10, pulse: { mean: 140, low: 110, high: 175, sd: 10 } }],
  }, '2026-12-26', 'heartRate');
  expect(timeline.archive[0]).toMatchObject({ mean: 111, high: 156, low: null, sd: null });
  expect(timeline.recent.at(-1).heartRate).toMatchObject({ mean: 125, low: 80, high: 175, sd: Math.sqrt(175) });
});
