import { useReducer } from 'react';
import { historyReducer, initialHistory } from '../history/historyState.js';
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
import { invalidateApiResources, isApiResourceFresh, primeApiResource, resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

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
    if (path.includes('view=timeline')) return { days: rangeDays('2012-01-01', '2012-01-03').days };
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
    expect(await screen.findByText('No daily budget yet')).toBeVisible();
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
    expect(rangeReads()).toBe(before + 1);
    expect(isApiResourceFresh(dayPath)).toBe(false);
    expect(isApiResourceFresh(unrelated)).toBe(true);
  });
});

describe('ProgressView network shape', () => {
  it('asks for its windows as RANGES — never one request per day', async () => {
    render(<MantineProvider><ProgressView /></MantineProvider>);
    await waitFor(() => {
      const ranges = apiMock.mock.calls.map(([p]) => p).filter((p) => p.includes('budget/range'));
      expect(ranges).toHaveLength(1);
    });
    const paths = apiMock.mock.calls.map(([p]) => p);
    // The fan-out this task removed. Fourteen of these is the regression.
    expect(paths.filter((p) => /health\/budget\?date=/.test(p))).toHaveLength(0);
    expect(paths.filter(p => p.includes('view=timeline'))).toHaveLength(1);
    expect(paths.filter(p => p.includes('range?from='))).toHaveLength(0);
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


it('links one timeline to the selected interval and opens exact dated logs', async () => {
  const onSelectDay = vi.fn();
  function Progress() {
    const [historyState, dispatchHistory] = useReducer(historyReducer, initialHistory);
    return <ProgressView {...{ historyState, dispatchHistory, onSelectDay }} />;
  }
  render(<MantineProvider><Progress /></MantineProvider>);
  fireEvent.click(await screen.findByText('Inspect 2012'));
  expect(screen.getAllByRole('slider')).toHaveLength(1);
  expect(screen.queryByTestId('hc')).toBeNull();
  const detail = screen.getByLabelText('Daily breakdown');
  expect(detail).toHaveTextContent(/Jan 1.+7, 2012/);
  const button = within(detail).getByRole('button', { name: /2012-01-03/ });
  expect(button).toHaveAccessibleName(/Food 1500 kcal/);
  expect(button).toHaveAccessibleName(/Exercise 300 kcal/);
  fireEvent.click(button);
  expect(onSelectDay).toHaveBeenCalledWith('2012-01-03');
  expect(screen.getByLabelText('Selected period').querySelector('[title]')).toHaveAttribute('title', '2012-01-01 – 2012-12-31');
});

it('retries the failed archive once while keeping the recent chart', async () => {
  const fallback = apiMock.getMockImplementation();
  let failed = false;
  apiMock.mockImplementation(async path => {
    const result = await fallback(path);
    if (path.includes('view=timeline') && !failed) {
      failed = true;
      throw new Error('Range unavailable');
    }
    return result;
  });
  render(<MantineProvider><ProgressView /></MantineProvider>);
  const history = screen.getByRole('region', { name: 'Daily calorie balance' });
  const retry = await within(history).findByRole('button', { name: 'Retry' });
  expect(await screen.findByText(/Recent balances only/)).toBeVisible();
  expect(screen.getByRole('slider')).toBeVisible();
  fireEvent.click(retry);
  expect(await screen.findByText('Inspect 2012')).toBeInTheDocument();
  expect(screen.getAllByRole('slider')).toHaveLength(1);
  expect(history).toHaveFocus();
  expect(apiMock.mock.calls.filter(([path]) => path.includes('budget/range'))).toHaveLength(3);
});

it('keeps focus on a visible balance region when retry discovers missing goals', async () => {
  const fallback = apiMock.getMockImplementation();
  let attempts = 0;
  apiMock.mockImplementation(async path => {
    const result = await fallback(path);
    if (!path.includes('view=timeline')) return result;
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

it('restores the selected chart on return and follows a new user’s display unit', async () => {
  const progressReturn = { current: { scroll: 145 } };
  const view = (userId, massUnit) => <MantineProvider>
    <HealthDisplayPreferencesProvider key={userId} userId={userId} massUnit={massUnit}>
      <main><ProgressView progressReturn={progressReturn} /></main>
    </HealthDisplayPreferencesProvider>
  </MantineProvider>;
  const { rerender } = render(view('first', 'lb'));
  expect(await screen.findByRole('slider')).toHaveFocus();
  expect(screen.getByRole('main').scrollTop).toBe(145);
  expect(screen.getByLabelText('Selected period')).toHaveTextContent('lb');
  resetApiResourceCache();
  rerender(view('other', 'kg'));
  expect(await screen.findByLabelText('Selected period')).toHaveTextContent('kg');
  expect(screen.getByLabelText('Selected period')).not.toHaveTextContent('lb');
});

it.each([500, 409])('replaces retained archive totals on a failed refresh (%i)', async status => {
  const fallback = apiMock.getMockImplementation();
  let reads = 0;
  apiMock.mockImplementation(async path => {
    if (path.includes('view=timeline') && ++reads === 2) {
      throw Object.assign(new Error('Archive failed'), { status });
    }
    return fallback(path);
  });
  render(<MantineProvider><ProgressView /></MantineProvider>);
  expect(await screen.findByText('Inspect 2012')).toBeInTheDocument();
  await act(async () => invalidateApiResources(path => path.includes('view=timeline')));
  await waitFor(() => expect(screen.queryByText('Inspect 2012')).toBeNull(), { timeout: 1500 });
  if (status === 409) {
    expect(screen.getByText('No daily budget yet')).toBeVisible();
    expect(screen.queryByLabelText('Daily breakdown')).toBeNull();
    expect(screen.getByLabelText('Goals').compareDocumentPosition(screen.getByLabelText('Daily calorie balance'))
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } else {
    expect(screen.getByText(/Recent balances only/)).toBeVisible();
    expect(within(screen.getByLabelText('Daily breakdown')).getByRole('button', { name: /Food 1500 kcal/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Inspect 2012')).toBeInTheDocument();
  }
});
