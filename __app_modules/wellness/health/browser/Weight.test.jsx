import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import HighchartsReact from 'highcharts-react-official';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import Weight from './Weight.jsx';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('highcharts', () => ({ default: {} }));
vi.mock('highcharts-react-official', () => ({ default: vi.fn(() => null) }));

it.each([
  ['kg', '90.7 kg'],
  ['lb', '200 lbs'],
])('shows the household unit (%s) in the weight summary, axis and tooltips', async (unit, label) => {
  const date = '2026-03-04';
  const history = { [date]: { date, measurement: 200, lbs_adjusted_average: 200,
    lbs_adjusted_average_7day_trend: -1, fat_percent_adjusted_average: 25, calorie_balance: 0 } };
  DaysideAPI.mockImplementation(async path => path === '/api/v1/health/context' ? { units: { mass: unit } } : history);
  render(<Weight />);

  expect(await screen.findByRole('cell', { name: label })).toBeTruthy();
  const suffix = unit === 'kg' ? 'kg' : 'lbs';
  const { options } = HighchartsReact.mock.lastCall[0];
  expect(options.yAxis.labels.format).toBe(`{value}\u00a0${suffix}`);
  for (const { type, data } of options.series) {
    const tooltip = options.plotOptions[type].tooltip.pointFormatter.call({ category: 'Day', y: data[0] });
    expect(tooltip).toContain(`${data[0].toFixed(1)} ${suffix}`);
  }
});
