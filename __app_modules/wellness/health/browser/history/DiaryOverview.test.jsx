import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { HealthDisplayPreferencesProvider } from '../display/HealthDisplayPreferences.jsx';
import { useHistory } from './useHistory.js';
import { DeficitTrend, DiaryOverview, WeightTrend } from './DiaryOverview.jsx';

vi.mock('./DiaryCharts.jsx', () => ({
  default: ({ rows, unit }) => <span data-deficits={unit ? undefined : JSON.stringify(rows.map(row => row.deficit))} data-testid={unit ? 'measurement' : 'balance'}>
    {rows.filter(row => (unit ? row.measurement : row.deficit) != null).length} of {rows.length}
  </span>,
}));

const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));

beforeEach(() => {
  resetApiResourceCache();
  api.mockReset();
});

function overview(weights, massUnit = 'lb') {
  const day = { complete: true, maintenance: 2000, exercise: 0, range: { floor: 1400, top: 1800 } };
  api.mockImplementation(async path => path.endsWith('/weight') ? weights : { days: [
    { ...day, date: '2026-08-08', declared: 'fasting', food: 0 },
    { ...day, date: '2026-09-04', food: 2200 },
    { ...day, date: '2026-09-05', food: 2000 },
    { ...day, date: '2026-09-06', food: 450 },
  ] });
  const inspect = vi.fn();
  function Overview() {
    const { recent, weights } = useHistory({ active: true, expanded: false, asOf: '2026-09-06', today: '2026-09-06' });
    return <DiaryOverview active recent={recent} weights={weights} date="2026-09-06" today="2026-09-06"
      onDateChange={vi.fn()} onInspect={inspect} />;
  }
  render(<MantineProvider><HealthDisplayPreferencesProvider userId="fixture" massUnit={massUnit}>
    <Overview />
  </HealthDisplayPreferencesProvider></MantineProvider>);
  return inspect;
}

it.each([['lb', '180.0 lb', '−2.0 lb'], ['kg', '81.6 kg', '−0.9 kg']])(
  'uses the latest measurement and seven-day adjusted trend in %s', async (unit, value, change) => {
    overview({
      '2026-08-07': { lbs_adjusted_average: 179 },
      '2026-08-30': { lbs_adjusted_average: 183 },
      '2026-09-04': { measurement: 180 },
      '2026-09-06': { lbs: 190, lbs_adjusted_average: 181, calorie_balance: -350 },
      '2026-09-07': { measurement: 200 },
    }, unit);
    expect(await screen.findByText(value)).toBeVisible();
    const weight = screen.getByRole('button', { name: 'Inspect weight' });
    expect(weight.querySelector('.health-weight-primary')).toHaveTextContent(unit === 'lb' ? '181.0 lb' : '82.1 kg');
    expect(weight.querySelector('.health-weight-latest')).toHaveTextContent(value);
    expect(weight.querySelector('[data-direction="down"]')).toHaveTextContent(change);
    expect(weight.querySelector('[data-direction="up"]')).toHaveTextContent(unit === 'lb' ? '+2.0 lb' : '+0.9 kg');
    expect(weight.querySelector('.health-trend-note')).toBeNull();
    expect(weight).toHaveTextContent('Sep 4');
    expect(weight).toHaveTextContent(change);
    expect(weight).toHaveTextContent(unit === 'lb' ? '30d trend+2.0 lb' : '30d trend+0.9 kg');
    expect(weight).toHaveTextContent('Est. deficit+350 kcal/day');
    expect(await screen.findByTestId('measurement')).toHaveTextContent('1 of 90');
  },
);

it('includes fasting and even days, excludes open days and keeps missing weight separate', async () => {
  const inspect = overview({ '2026-09-06': { lbs: 180 } });
  expect(await screen.findByText('+600 kcal/day')).toBeVisible();
  const balance = screen.getByRole('button', { name: 'Inspect deficit' });
  expect(balance).toHaveTextContent('3/30 usable days');
  expect(await screen.findByTestId('balance')).toHaveTextContent('3 of 30');
  const values = JSON.parse(screen.getByTestId('balance').dataset.deficits);
  expect(values[0]).toBe(2000);
  expect(values.slice(-4)).toEqual([null, -200, 0, null]);
  const weight = screen.getByRole('button', { name: 'Inspect weight' });
  expect(weight).toHaveTextContent('No weigh-ins');
  fireEvent.click(weight);
  fireEvent.click(balance);
  expect(inspect.mock.calls).toEqual([['weight', weight], ['balance', balance]]);
});

it('shows a negative surplus from the selected day slope independently of the logged month', async () => {
  overview({ '2026-09-06': { measurement: 180, calorie_balance: 210 } });
  expect(await screen.findByText('−210 kcal/day')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Inspect weight' })).toHaveTextContent('Est. surplus');
  expect(await screen.findByText('+600 kcal/day')).toBeVisible();
});

it('shows the configured deficit window independently of weight and week', async () => {
  const day = { date: '2026-12-25', complete: true, maintenance: 2000, exercise: 0, food: 2200, range: { floor: 1400, top: 1800 } };
  const recent = { days: [day], byDate: new Map([[day.date, day]]) };
  render(<MantineProvider><DeficitTrend recent={recent} days={7} date="2026-12-26" today="2026-12-26" /></MantineProvider>);
  expect(await screen.findByTestId('balance')).toHaveTextContent('1 of 7');
  expect(screen.getByText('−200 kcal/day')).toBeVisible();
  expect(screen.queryByLabelText('Inspect weight')).toBeNull();
});

it('can hide the weight projection and earlier history independently of the 90 day trend', () => {
  const weights = { data: { first: '2020-01-01', archive: [{}], recent: {
    '2026-11-26': { measurement: 174, lbs_adjusted_average: 174 },
    '2026-12-26': { measurement: 171, lbs_adjusted_average: 171 },
  } } };
  const trend = options => <MantineProvider><WeightTrend date="2026-12-26" wide weights={weights} {...options} /></MantineProvider>;
  const ui = render(trend({}));
  expect(screen.getByText('Weight · 2020–2026')).toBeVisible();
  expect(screen.getByText('168.0 lb')).toBeVisible();
  ui.rerender(trend({ history: 'recent', projectionDays: 0 }));
  expect(screen.getByText('Weight · 90 days')).toBeVisible();
  expect(screen.getByText('−3.0 lb')).toBeVisible();
  expect(screen.queryByText('168.0 lb')).toBeNull();
});

it('keeps the dated weigh-in and all six slots through loading and failed refresh', () => {
  const trend = weights => <MantineProvider><WeightTrend date="2026-12-26" wide weights={weights} /></MantineProvider>;
  const ui = render(trend({ loading: true }));
  const stats = ui.container.querySelector('.health-weight-stats');
  expect(stats.children).toHaveLength(6);
  ui.rerender(trend({ data: { recent: { '2026-12-24': { measurement: 171.1 } } }, error: new Error('offline') }));
  expect(stats.children).toHaveLength(6);
  expect(stats).not.toHaveTextContent(/unavailable/i);
  expect(stats.querySelector('time')).toHaveAttribute('datetime', '2026-12-24');
  expect(stats).toHaveTextContent('171.1 lb');
});
