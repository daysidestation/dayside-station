import { expect, it } from 'vitest';
import { weightTimeline } from './weightTimeline.mjs';
import { HealthOperations } from './HealthOperations.mjs';

it('leaves the regular weight operation alone and aggregates days once, honoring source timestamps', async () => {
  const processed = { '2026-12-25': { measurement: 155, lbs_adjusted_average: 156 } };
  let reads = 0;
  const operations = new HealthOperations({ healthData: {
    loadWeightData: async () => processed,
    loadWeightReadings: async () => {
      reads++;
      return [
        { date: '2002-12-31', time: 1, lbs: 130 }, { date: '2003-01-01', time: 1, lbs: 130 },
        { date: '2002-12-31', time: 2, lbs: 120 }, { date: '2003-01-03', time: 3, lbs: 140 },
        { date: '2026-09-27', lbs: 145 }, { date: '2026-09-28', lbs: 150 }, { date: '2026-12-27', lbs: 200 },
      ];
    },
  } });
  expect(await operations.readWeight('member')).toBe(processed);
  expect(reads).toBe(0);
  const t = await operations.readWeightTimeline('member', { through: '2026-12-26' });
  expect([...new Set(t.archive.map(p => p.unit))]).toEqual(['year', 'quarter', 'month', 'week']);
  expect(t.archive[0]).toMatchObject({ from: '2002-12-31', days: 1, mean: 120, low: 120, high: 120 });
  expect(t.archive.at(-1)).toMatchObject({ to: '2026-09-27', days: 1, mean: 145 });
  expect(t.archive.filter(row => row.mean == null)).toHaveLength(t.archive.length - 3);
  expect(Object.keys(t.recent)).toHaveLength(90);
  expect(t.recent['2026-09-28'].measurement).toBe(150);
  expect(t.latest).toEqual({ date: '2026-12-25', measurement: 155 });
  for (let i = 1; i < t.archive.length; i++) {
    expect(Date.parse(t.archive[i].from) - Date.parse(t.archive[i - 1].to)).toBe(86400000);
  }
});

it('handles a short archive, the selected start and a leap day without inventing readings', () => {
  const t = weightTimeline({ from: '2024-02-29', through: '2024-05-29',
    readings: [{ date: '2024-02-28', lbs: 180 }, { date: '2024-02-29', lbs: 150 }] });
  expect(t.archive).toEqual([{ unit: 'week', from: '2024-02-29', to: '2024-02-29', days: 1, mean: 150, low: 150, high: 150 }]);
  expect(t.recent['2024-03-01'].measurement).toBeNull();
  expect(weightTimeline({ through: '2026-01-02' }).archive).toEqual([]);
});

it('keeps pre-start analytics out of the fixed daily window', () => {
  const t = weightTimeline({ from: '2026-01-02', through: '2026-01-03',
    processed: { '2026-01-01': { measurement: 150, lbs_adjusted_average: 152 } } });
  expect(t.recent['2026-01-01']).toMatchObject({ measurement: null, lbs_adjusted_average: null });
});

it('serves just one measured value per date for the on-demand period browser', () => {
  const data = weightTimeline({ through: '2026-12-26', history: true,
    readings: [{ date: '2002-12-31', time: 1, lbs: 135 }, { date: '2002-12-31', time: 2, lbs: 130 }],
    processed: { '2026-12-25': { measurement: 150, calorie_balance: 100 }, '2026-12-26': { lbs: 150 } } });
  expect(data).toEqual({ '2002-12-31': { measurement: 130 }, '2026-12-25': { measurement: 150 } });
});
