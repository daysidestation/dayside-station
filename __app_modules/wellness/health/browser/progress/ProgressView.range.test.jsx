import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

// Stub the chart renderer so these tests can exercise the real Progress view
// and its resource reads without requiring a browser layout engine.
const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => apiMock(...a) }));
vi.mock('highcharts', () => ({ default: {} }));
vi.mock('highcharts-react-official', () => ({ default: () => <div data-testid="hc" /> }));

import { ProgressView } from "./ProgressView.jsx";
import { HealthDisplayPreferencesProvider } from "../display/HealthDisplayPreferences.jsx";
import { isApiResourceFresh, primeApiResource, resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

const rangeDays = (from, to) => {
  const days = [];
  for (const d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    days.push({ date, budget: 2000, food: 1500, exercise: 300, remaining: 800, status: 'under', macros: {} });
  }
  return { days };
};

beforeEach(() => {
  resetApiResourceCache();
  apiMock.mockReset();
  apiMock.mockImplementation(async (path) => {
    if (path.includes('budget/range')) {
      const p = new URLSearchParams(path.split('?')[1]);
      return rangeDays(p.get('from'), p.get('to'));
    }
    if (path === 'api/v1/health/weight') return {};
    if (path.includes('health/goals')) return { goals: { heightIn: 70, birthYear: 1986, sex: 'male' } };
    return {};
  });
});

describe('ProgressView resource reads', () => {
  it('asks for goals in plain words when none are set', async () => {
    const fallback = apiMock.getMockImplementation();
    apiMock.mockImplementation((path, ...args) => {
      if (path === 'api/v1/health/goals') return Promise.resolve({ goals: null });
      if (path.includes('budget/range')) return Promise.reject(Object.assign(new Error('HTTP 409: Conflict - {"code":"GOALS_NOT_CONFIGURED"}'), { status: 409 }));
      return fallback(path, ...args);
    });
    render(<MantineProvider><ProgressView /></MantineProvider>);
    expect(await screen.findAllByText('No daily budget yet')).toHaveLength(2);
    expect(screen.queryByText(/409/)).toBeNull();
  });

  it('retries a failed initial goals read and opens the editor with the saved goals', async () => {
    const fallback = apiMock.getMockImplementation();
    let rejectInitialGoals;
    const initialGoals = new Promise((_, reject) => { rejectInitialGoals = reject; });
    let goalReads = 0;
    apiMock.mockImplementation((path, ...args) => {
      if (path === 'api/v1/health/goals') {
        if (++goalReads === 1) return initialGoals;
        return Promise.resolve({ goals: { sex: 'female', targetWeightLbs: 155, weeklyRateLbs: 0.5, budgetFloor: 1500, heightIn: 66, birthYear: 1986 } });
      }
      return fallback(path, ...args);
    });

    render(<MantineProvider><ProgressView /></MantineProvider>);
    expect(screen.queryByRole('button', { name: 'Edit goals' })).toBeNull();
    await act(async () => { rejectInitialGoals(new Error('Goals unavailable')); });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Goals failed to load');
    expect(screen.queryByRole('button', { name: 'Edit goals' })).toBeNull();

    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Target 155 lb · 0.5 lb/week · Floor 1500 kcal')).toBeVisible();
    const goalsCalls = apiMock.mock.calls.filter(([path]) => path === 'api/v1/health/goals');
    expect(goalsCalls.map(([, , method]) => method)).toEqual(['GET', 'GET']);
    fireEvent.click(screen.getByRole('button', { name: 'Edit goals' }));
    expect(await screen.findByLabelText('Target weight')).toHaveValue('155 lbs');
    expect(document.querySelector('.mantine-NumberInput-control')).toBeNull();
  });

  it('reads Health weight history and shows the latest adjusted weight', async () => {
    const fallback = apiMock.getMockImplementation();
    apiMock.mockImplementation((path) => path === 'api/v1/health/weight' ? Promise.resolve({
      '2026-09-03': { date: '2026-09-03', lbs: 172.4, measurement: 172.4, lbs_adjusted_average: 172.0 },
      '2026-09-10': { date: '2026-09-10', lbs: 170.9, measurement: 170.9, lbs_adjusted_average: 171.6 },
    }) : fallback(path));

    render(<MantineProvider><ProgressView /></MantineProvider>);
    expect(await screen.findByText('Weight · as of 2026-09-10')).toBeVisible();
    expect(screen.getByText('171.6')).toBeVisible();
    const weightCalls = apiMock.mock.calls.filter(([path]) => path === 'api/v1/health/weight');
    expect(weightCalls.map(([, , method]) => method)).toEqual(['GET']);
  });
});

describe('committed Health writes', () => {
  it('refreshes goals in a replacement Progress view after the original save finishes', async () => {
    const fallback = apiMock.getMockImplementation();
    const save = Promise.withResolvers();
    let target = 155;
    apiMock.mockImplementation((path, body, method) => {
      if (path !== 'api/v1/health/goals') return fallback(path, body, method);
      if (method === 'PUT') return save.promise.then(() => { target = 160; });
      return Promise.resolve({ goals: { targetWeightLbs: target } });
    });
    const mount = () => render(<MantineProvider><ProgressView /></MantineProvider>);
    const first = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit goals' }));
    fireEvent.change(await screen.findByLabelText('Target weight'), { target: { value: '160' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save goals' }));
    expect(apiMock).toHaveBeenCalledWith('api/v1/health/goals', expect.objectContaining({ targetWeightLbs: 160 }), 'PUT');
    first.unmount();
    mount();
    await screen.findByText(/Target 155 lb/);
    const rangeReads = () => apiMock.mock.calls.filter(([path]) => path.includes('budget/range')).length;
    const before = rangeReads();
    const dayPath = 'api/v1/health/day?date=2026-09-23';
    const unrelated = 'api/v1/health/dashboard';
    primeApiResource(dayPath, { budget: {} });
    primeApiResource(unrelated, {});
    await act(async () => save.resolve());
    expect(await screen.findByText(/Target 160 lb/)).toBeVisible();
    expect(rangeReads()).toBe(before + 2);
    expect(isApiResourceFresh(dayPath)).toBe(false);
    expect(isApiResourceFresh(unrelated)).toBe(true);
  });
});

describe('ProgressView network shape', () => {
  it('asks for its windows as RANGES — never one request per day', async () => {
    render(<MantineProvider><ProgressView /></MantineProvider>);
    await waitFor(() => {
      const ranges = apiMock.mock.calls.map(([p]) => p).filter((p) => p.includes('budget/range'));
      expect(ranges).toHaveLength(2);
    });
    const paths = apiMock.mock.calls.map(([p]) => p);
    // The fan-out this task removed. Fourteen of these is the regression.
    expect(paths.filter((p) => /health\/budget\?date=/.test(p))).toHaveLength(0);
    // 14-day adherence and 30-day intake-vs-burn, one request each.
    const ranges = paths.filter((p) => p.includes('budget/range'));
    expect(new Set(ranges).size).toBe(2);
    expect(ranges.every((p) => /from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/.test(p))).toBe(true);
  });

  it('renders both range surfaces off those requests', async () => {
    render(<MantineProvider><ProgressView /></MantineProvider>);
    await waitFor(() => expect(document.querySelectorAll('.health-monthblock__fill').length).toBe(14));
    expect(document.querySelectorAll('.health-intakeburn__bar--intake').length).toBe(30);
    expect(document.querySelectorAll('.health-intakeburn__bar--burn').length).toBe(30);
  });
});

describe('a household set to kilograms', () => {
  const stored = { sex: 'male', targetWeightLbs: 176.37, weeklyRateLbs: 1, budgetFloor: 1500, heightIn: 70, birthYear: 1986 };
  const weights = Object.fromEntries(['2026-09-01', '2026-09-08'].map((date, i) => [date,
    { date, lbs: 172 - i, measurement: 172 - i, lbs_adjusted_average: 171.6 - i, fat_percent_adjusted_average: 24 }]));
  const kilograms = () => render(<MantineProvider>
    <HealthDisplayPreferencesProvider userId="fixture" massUnit="kg"><ProgressView /></HealthDisplayPreferencesProvider>
  </MantineProvider>);

  it('reads its goals and weight in kilograms, and saves what is typed as pounds', async () => {
    const fallback = apiMock.getMockImplementation();
    const saved = [];
    apiMock.mockImplementation((path, body, method) => {
      if (path === 'api/v1/health/goals' && method === 'PUT') { saved.push(body); return Promise.resolve({ goals: body }); }
      if (path === 'api/v1/health/goals') return Promise.resolve({ goals: stored });
      if (path === 'api/v1/health/weight') return Promise.resolve(weights);
      return fallback(path, body, method);
    });
    kilograms();

    // 176.37 lb is 80 kg; 1 lb a week is 0.45 kg a week; 170.6 lb is 77.4 kg.
    expect(await screen.findByText(/Target 80 kg · 0\.45 kg\/week/)).toBeTruthy();
    expect(await screen.findByText('77.4')).toBeTruthy();
    expect(screen.queryByText(/\blbs?\b/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Edit goals' }));
    const target = await screen.findByLabelText('Target weight');
    expect(target.value).toBe('80 kg');
    fireEvent.change(target, { target: { value: '82' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save goals' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].targetWeightLbs).toBeCloseTo(180.78, 2);
    // A field nobody touched goes back exactly as it was stored.
    expect(saved[0].weeklyRateLbs).toBe(1);
  });
});


it('reuses the existing range reads and connects each balance to the diary', async () => {
  const onSelectDay = vi.fn();
  render(<MantineProvider><ProgressView onSelectDay={onSelectDay} /></MantineProvider>);
  const history = await screen.findByRole('region', { name: 'Daily calorie balance' });
  expect(history).toBeVisible();
  const buttons = await within(history).findAllByRole('button');
  expect(buttons).toHaveLength(30);
  const ranges = apiMock.mock.calls.filter(([path]) => path.includes('budget/range'));
  expect(ranges).toHaveLength(2);
  fireEvent.click(buttons.at(-1));
  expect(onSelectDay).toHaveBeenCalledWith(new URLSearchParams(ranges[0][0].split('?')[1]).get('to'));
});

it('retries the shared 30-day range once and restores both charts', async () => {
  const fallback = apiMock.getMockImplementation();
  let failed = false;
  apiMock.mockImplementation(async path => {
    const result = await fallback(path);
    if (result.days?.length === 30 && !failed) {
      failed = true;
      throw new Error('Range unavailable');
    }
    return result;
  });
  render(<MantineProvider><ProgressView /></MantineProvider>);
  const history = screen.getByRole('region', { name: 'Daily calorie balance' });
  fireEvent.click(await within(history).findByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('region', { name: 'Intake vs burn' })).toBeVisible();
  expect(within(history).getAllByRole('button')).toHaveLength(30);
  expect(history).toHaveFocus();
  expect(apiMock.mock.calls.filter(([path]) => path.includes('budget/range'))).toHaveLength(3);
});

it('keeps focus on a visible balance region when retry discovers missing goals', async () => {
  const fallback = apiMock.getMockImplementation();
  let attempts = 0;
  apiMock.mockImplementation(async path => {
    const result = await fallback(path);
    if (result.days?.length !== 30) return result;
    if (++attempts === 1) throw new Error('Range unavailable');
    throw Object.assign(new Error('GOALS_NOT_CONFIGURED'), { status: 409 });
  });
  render(<MantineProvider><ProgressView /></MantineProvider>);
  const history = screen.getByRole('region', { name: 'Daily calorie balance' });
  fireEvent.click(await within(history).findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No daily budget yet')).toBeVisible();
  expect(history).toHaveFocus();
  expect(history).toBeVisible();
});
