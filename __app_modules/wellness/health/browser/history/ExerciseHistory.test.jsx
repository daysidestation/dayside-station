import { expect, it } from 'vitest';
import { exerciseTooltip } from './ExerciseHistory.jsx';

it('rounds logged minutes while retaining one decimal for the daily average', () => {
  const period = { from: '2025-07-01', to: '2025-07-31', mean: 28.8, total: 893.9500000000002, days: 24 };
  expect(exerciseTooltip(period)).toBe('2025-07-01 – 2025-07-31<br/><b>28.8 min/day</b><br/>894 min logged · 24 active days');
  expect(exerciseTooltip({ date: period.from, minutes: 22.299999999999997 })).toBe('2025-07-01<br/><b>22 min</b>');
});
