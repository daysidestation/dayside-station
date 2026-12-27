import { expect, it } from 'vitest';
import { exerciseTooltip } from './ExerciseHistory.jsx';

it('rounds logged minutes while retaining one decimal for the daily average', () => {
  const period = { from: '2025-07-01', to: '2025-07-31', mean: 28.8, total: 893.9500000000002, days: 24 };
  expect(exerciseTooltip(period)).toBe('2025-07-01 – 2025-07-31<br/><b>28.8 min/day</b><br/>894 min logged · 24 active days');
  expect(exerciseTooltip({ date: period.from, minutes: 22.299999999999997 })).toBe('2025-07-01<br/><b>22 min</b>');
});

it('identifies recorded daily ranges and formats distance and pulse without floating point noise', () => {
  const day = { date: '2026-12-25', miles: 3.12345123, heartRate: { mean: 130.23, sd: 16.36, low: 95, high: 161 } };
  expect(exerciseTooltip(day, 'miles')).toContain('3.12 mi');
  expect(exerciseTooltip(day, 'heartRate')).toContain('130 bpm avg · 95 min · 161 max · SD 16.4');
  expect(exerciseTooltip({ from: day.date, to: day.date, low: 20, q1: 30, median: 35, q3: 40, high: 50, days: 3, total: 105 }))
    .toContain('Median 35 min');
});
