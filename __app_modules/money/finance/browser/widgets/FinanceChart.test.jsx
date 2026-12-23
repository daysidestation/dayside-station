import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api }));
vi.mock('highcharts-react-official', () => ({ default: () => <div data-testid="chart" /> }));
import { FinanceChart } from './FinanceChart.jsx';

const refused = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const month = { budget: 100, balance: 40, spending: 60 };
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

describe('FinanceChart', () => {
  beforeEach(() => { vi.useFakeTimers(); api.mockReset(); });
  afterEach(() => vi.useRealTimers());

  it.each([401, 403])('asks for a sign-in when the server answers %s', async (status) => {
    api.mockRejectedValue(refused(status));
    render(<FinanceChart />); await flush();
    expect(screen.getByText('Sign in to see finances')).toBeTruthy();
  });

  it('shows what was spent, not the budget that is still planned', async () => {
    api.mockResolvedValue({ budget: 100, balance: 40, spending: 100, spent: 60 });
    render(<FinanceChart />); await flush();
    expect(screen.getByText('$60')).toBeTruthy();
    expect(screen.queryByText('$100')).toBeNull();
  });

  it('says finances are unavailable on another failure, then recovers without a reload', async () => {
    api.mockRejectedValueOnce(refused(502)).mockResolvedValue(month);
    render(<FinanceChart />); await flush();
    expect(screen.getByText('Finances unavailable')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(screen.queryByText('Finances unavailable')).toBeNull();
    expect(screen.getByTestId('chart')).toBeTruthy();
  });

  it('keeps the chart when a later refresh fails for a passing reason', async () => {
    api.mockResolvedValueOnce(month).mockRejectedValue(refused(502));
    render(<FinanceChart />); await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000); });
    expect(api).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('chart')).toBeTruthy();
  });
});
