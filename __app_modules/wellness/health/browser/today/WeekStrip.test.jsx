import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => apiMock(...a) }));

import { WeekStrip } from "./WeekStrip.jsx";
import { resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

function r(ui) { return render(<MantineProvider>{ui}</MantineProvider>); }

const dayFor = date => {
  const overrides = {
    '2026-09-01': { food: 2450, zone: 'past-even' },
    '2026-09-02': { food: 0, declared: 'fasting' },
    '2026-09-03': { error: 'NO_WEIGHT_DATA' },
    '2026-09-04': { food: 0, complete: false, loggingStatus: 'unlogged' },
    '2026-09-05': { food: 900, fastedMeals: ['lunch'] },
  };
  return { date, range: { floor: 1200, top: 1600 }, maintenance: 2000,
    exercise: 300, food: 1450, complete: true, zone: 'in-range', loggingStatus: 'logged', ...overrides[date] };
};

const RANGE_PATH = 'api/v1/health/budget/range?from=2026-08-31&to=2026-09-06';

beforeEach(() => {
  resetApiResourceCache();
  apiMock.mockReset();
  apiMock.mockImplementation(async (path) => {
    const [, qs] = path.split('?');
    const params = new URLSearchParams(qs);
    const from = params.get('from'); const to = params.get('to');
    const dates = [];
    for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      dates.push(d.toISOString().slice(0, 10));
    }
    return { days: dates.map(dayFor) };
  });
});

const strip = (props = {}) => r(<WeekStrip date="2026-09-06" today="2026-09-06" onDateChange={() => {}} {...props} />);

describe('WeekStrip', () => {
  it('keeps the week total and retries a failed refresh of this range', () => {
    const day = dayFor('2026-08-31');
    const reload = vi.fn();
    strip({ recent: { from: day.date, to: '2026-09-06', days: [day],
      byDate: new Map([[day.date, day]]), error: new Error('offline'), reload } });
    expect(screen.getByText('850 kcal deficit')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cached · Retry' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('nets all completed outcomes including the surplus', async () => {
    strip();
    expect(await screen.findByText('4,400 kcal deficit')).toBeVisible();
    expect(screen.getByText(/Avg 1,100 kcal.*4 usable days/)).toBeVisible();
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it('distinguishes an unavailable week from break-even', async () => {
    apiMock.mockResolvedValueOnce({ days: [] });
    strip();
    expect(await screen.findByText('Net —')).toBeVisible();
    expect(screen.getByText(/0 usable days/)).toBeVisible();
  });

  it('makes ONE range request for the whole strip, not one per day', async () => {
    strip();
    await waitFor(() => expect(document.querySelectorAll('.health-weekstrip__cell').length).toBe(7));
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock).toHaveBeenCalledWith(RANGE_PATH, {}, 'GET', expect.anything());
  });

  it('shows directions and unsigned amounts and counts only usable days', async () => {
    strip();
    expect(await screen.findByRole('button', { name: /August 31, 2026.*850 kcal deficit/ })).toHaveTextContent('↓850');
    expect(screen.getByRole('button', { name: /September 1, 2026.*150 kcal surplus/ })).toHaveTextContent('↑150');
    expect(screen.getByText('Surplus')).toBeVisible();
    expect(screen.getByText(/Avg 1,100 kcal.*4 usable days/)).toBeVisible();
    expect(screen.getByText('Fasted').closest('button')).toHaveTextContent('↓2300');
    expect(screen.getByRole('button', { name: /Confirmed below floor/ })).toHaveTextContent('↓1400');
    expect(screen.getByRole('button', { current: 'date' })).toHaveAccessibleName(/In progress/);
    expect(screen.getByRole('button', { current: 'date' })).toHaveTextContent('Today');
    expect(screen.getByText('Unlogged')).toBeVisible();
    expect(screen.getByRole('button', { name: /No weight/ })).toBeVisible();
  });

  it('shows and announces goal standing for completed deficits', async () => {
    apiMock.mockResolvedValueOnce({ days: [
      dayFor('2026-08-31'), { ...dayFor('2026-09-01'), food: 2100 }, dayFor('2026-09-05'),
    ] });
    strip();
    for (const [label, compact] of [['Within goal', 'Deficit'], ['Over goal', 'Deficit'], ['Confirmed below floor', 'Low']]) {
      const cell = await screen.findByRole('button', { name: new RegExp(label) });
      expect(cell).toHaveAccessibleName(new RegExp(label));
      expect(cell.querySelector('.health-weekstrip__short')).toHaveTextContent(compact);
    }
  });

  it('distinguishes a small amber deficit from a red surplus and never signs the average', async () => {
    apiMock.mockResolvedValueOnce({ days: [
      { ...dayFor('2026-08-31'), food: 2276 }, { ...dayFor('2026-09-01'), food: 2884 },
    ] });
    strip();
    const amber = await screen.findByRole('button', { name: /Over goal.*24 kcal deficit/ });
    expect(amber.querySelector('.health-weekstrip__kcal--yellow')).toHaveTextContent('↓24');
    expect(amber.querySelector('.health-weekstrip__short')).toHaveTextContent('Deficit');
    const red = screen.getByRole('button', { name: /584 kcal surplus/ });
    expect(red.querySelector('.health-weekstrip__kcal--red')).toHaveTextContent('↑584');
    expect(screen.getByText('560 kcal surplus')).toBeVisible();
    expect(screen.getByText(/Avg 280 kcal.*2 usable days/)).toBeVisible();
  });

  it('shows partial logs separately and includes break-even days', async () => {
    apiMock.mockResolvedValueOnce({ days: [
      { ...dayFor('2026-08-31'), complete: false },
      { ...dayFor('2026-09-01'), food: 2300 },
    ] });
    strip();
    expect(await screen.findByText('Partial')).toBeVisible();
    expect(screen.getByRole('button', { name: /break even/i })).toHaveTextContent('0');
    expect(screen.getByText(/0 kcal.*1 usable day/)).toBeVisible();
  });

  it('keeps navigation available on a failed range', async () => {
    apiMock.mockRejectedValueOnce(new Error('offline'));
    strip();
    expect(await screen.findByText(/could not load/i)).toBeVisible();
    expect(screen.getByLabelText('Jump to date')).toBeEnabled();
  });

  it('pages into December without selecting a different day', () => {
    const pick = vi.fn(), page = vi.fn();
    r(<WeekStrip enabled date="2027-01-04" today="2027-01-04" viewportEnd="2027-01-10"
      onDateChange={pick} onViewportChange={page} />);
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(page).toHaveBeenCalledWith('2027-01-03');
    expect(pick).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Jump to date')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /January 5, 2027/ })).toBeDisabled();
  });

  it('distinguishes today from the selected day', () => {
    strip({ date: '2026-08-31' });
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName(/August 31/);
    expect(screen.getByRole('button', { current: 'date' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('never reaches past today, even when the viewed date somehow has', async () => {
    strip({ date: '2026-12-25', today: '2026-09-06' });
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
    expect(apiMock).toHaveBeenCalledWith(RANGE_PATH, {}, 'GET', expect.anything());
  });

  it('tapping a cell jumps the viewed date', async () => {
    const onDateChange = vi.fn();
    strip({ onDateChange });
    await waitFor(() => expect(document.querySelectorAll('.health-weekstrip__cell').length).toBe(7));
    fireEvent.click(document.querySelectorAll('.health-weekstrip__cell')[0]);
    expect(onDateChange).toHaveBeenCalledWith('2026-08-31');
  });

  it('uses readable weekday names and marks the month boundary', async () => {
    strip();
    await screen.findByText('Thu');
    expect(screen.getByText('Fri')).toBeTruthy();
    expect(screen.getByText(/Aug.*Sep/)).toBeTruthy();
    expect(document.querySelectorAll('.health-weekstrip__cell--month-start')).toHaveLength(1);
  });

  it('selecting a visible day does not move the seven-day window', async () => {
    function Harness() {
      const [date, setDate] = useState('2026-09-06');
      return <WeekStrip date={date} today="2026-09-06" onDateChange={setDate} />;
    }
    r(<Harness />);
    await screen.findByText('↓850');
    const before = [...document.querySelectorAll('.health-weekstrip__cell')].map((cell) => cell.getAttribute('aria-label'));
    fireEvent.click(document.querySelectorAll('.health-weekstrip__cell')[2]);
    await waitFor(() => expect(document.querySelector('.health-weekstrip__cell--active')).toBe(document.querySelectorAll('.health-weekstrip__cell')[2]));
    const after = [...document.querySelectorAll('.health-weekstrip__cell')].map((cell) => cell.getAttribute('aria-label'));
    expect(after).toEqual(before);
  });

  it('moves by an explicit week and disables forward navigation at today', async () => {
    const onDateChange = vi.fn();
    strip({ onDateChange });
    await screen.findByRole('button', { name: 'Previous week' });
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(onDateChange).not.toHaveBeenCalled();
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/health/budget/range?from=2026-08-24&to=2026-08-30', {}, 'GET', expect.anything()));
  });
});
