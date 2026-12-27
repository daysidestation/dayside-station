import { expect, it } from 'vitest';
import { exerciseTooltip, chartOptions, rollingAverage } from './ExerciseHistory.jsx';

it('titles whole months concisely and preserves exact partial dates and totals', () => {
  const period = { from: '2025-07-01', to: '2025-07-31', mean: 28.8, total: 893.9500000000002, days: 24 };
  const html = exerciseTooltip(period);
  expect(html).toContain('July 2025');
  expect(html).toContain('28.8 min/day');
  expect(html).toContain('14h 54m');
  expect(html).not.toContain('000000');
  expect(exerciseTooltip({ ...period, from: '2025-07-02' })).toContain('Jul 2');
  expect(exerciseTooltip({ date: period.from, minutes: 22.299999999999997 })).toContain('22 min');
});

it('pairs each reading with its label and gives units once per range', () => {
  const day = { date: '2026-12-25', miles: 3.12345123, heartRate: { mean: 130.23, sd: 16.36, low: 95, high: 161 } };
  expect(exerciseTooltip(day, 'miles')).toContain('3.12 mi');
  const hr = exerciseTooltip(day, 'heartRate');
  for (const value of ['130 bpm', '95–161 bpm', '16.4 bpm']) expect(hr).toContain(value);
  const tip = exerciseTooltip({ from: day.date, to: day.date, low: 20, q1: 30, median: 35, q3: 40, high: 50, days: 3, total: 105 });
  expect(tip).toMatch(/Median.*35 min.*30–40 min.*20–50 min/);
});

it('keeps historic spikes out of the recent scale and exposes their full value', () => {
  const recent = Array.from({ length: 90 }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), minutes: 50,
  }));
  const archive = [{ from: '2024-01-01', to: '2024-12-31', unit: 'year', days: 120,
    low: 10, q1: 25, median: 35, q3: 50, high: 550, total: 5200 }];
  const options = chartOptions({ recent, archive }, {});
  expect(options.chart.alignTicks).toBe(false);
  expect(options.yAxis).toHaveLength(2);
  expect(options.series.find(s => s.type === 'boxplot').yAxis).toBe(1);
  const peak = options.series.find(s => s.type === 'scatter').data[0];
  expect(exerciseTooltip(peak.custom)).toContain('10–550 min');
  expect(options.series.find(s => s.type === 'column').data[0].y).toBe(50);
});

it('averages a full seven-day window without inventing readings for gaps', () => {
  const rows = [100, null, null, 0, null, 60, null, 30].map(minutes => ({ minutes }));
  expect(rollingAverage(rows, 'minutes', 5)).toBeNull();
  expect(rollingAverage(rows, 'minutes', 7)).toBe(30);
  expect(rollingAverage(rows, 'miles', 7)).toBeNull();
});
