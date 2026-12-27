import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';

const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));

import { setToken } from '../../../../../frontend/src/lib/auth.js';
import { primeApiResource, resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { useCleanup } from '../cleanup/CleanupQuestions.jsx';
import { TodayView } from './TodayView.jsx';
import { useHealthDay } from './useHealthDay.js';
import { useHealthDayPrefetch } from './useHealthDayPrefetch.js';

const YESTERDAY = '2026-09-21';
const TODAY = '2026-09-22';
const dayPath = date => `api/v1/health/day?date=${date}`;
const BUDGET = { budget: 2000, food: 0, exercise: 0, remaining: 2000, status: 'under', sessions: [] };

let status; // null: answered; a number: that refusal
let visibility;
let writes;
const calls = () => api.mock.calls.map(([path]) => path);
// What the prefetch asks for: other days than the one on screen, and the meals' shortlists.
const background = date => calls().filter(path => path.includes('catalog/suggest?bucket=')
  || (/(health\/day|pending|observations)\?date=/.test(path) && !path.endsWith(date)));
// In small steps: React draws only between them, and a poll waits for the drawing.
const wait = async ms => {
  for (let left = ms; left > 0; left -= 500) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, 500)); });
};
const show = async state => {
  visibility.mockReturnValue(state);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await wait(500);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${YESTERDAY}T12:00:00`));
  visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  resetApiResourceCache();
  status = null;
  writes = [];
  api.mockReset().mockImplementation(async (path, _data, method = 'GET') => {
    if (method !== 'GET') writes.push(path);
    const answer = status; // decided when the request comes in, not when it is answered
    await new Promise(resolve => { setTimeout(resolve, 20); });
    if (answer) throw Object.assign(new Error(`HTTP ${answer}`), { status: answer });
    if (method !== 'GET') return {};
    if (path.includes('health/day?')) return { items: [], budget: BUDGET, revision: 1 };
    if (path.includes('observations')) return { observations: [] };
    if (path.includes('pending')) return { pending: [] };
    if (path.includes('dashboard')) return { today: { coaching: [] } };
    if (path.includes('budget')) return BUDGET;
    return {};
  });
});
afterEach(() => {
  visibility.mockRestore();
  vi.useRealTimers();
  localStorage.removeItem('ds_token');
});

const page = () => render(<MemoryRouter><MantineProvider><TodayView /></MantineProvider></MemoryRouter>);
const hooks = initialDate => renderHook(({ date }) => {
  const day = useHealthDay(date);
  useHealthDayPrefetch(date, { ready: day.ready });
  return day;
}, { initialProps: { date: initialDate } });

it('asks once for a refused new day, and once more after the sign-in with the usual 25 behind it', async () => {
  vi.setSystemTime(new Date(`${YESTERDAY}T23:59:00`));
  const view = hooks(YESTERDAY);
  await wait(3000);
  expect(background(YESTERDAY)).toHaveLength(25);

  status = 401;
  vi.setSystemTime(new Date(`${TODAY}T00:00:05`));
  api.mockClear();
  view.rerender({ date: TODAY });
  await wait(1000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await wait(60000);
  await show('hidden');
  await show('visible');
  await wait(15000);
  expect(calls()).toEqual([dayPath(TODAY)]);

  status = null;
  api.mockClear();
  await act(async () => { setToken('signed-in'); });
  await wait(3000);
  expect(calls().filter(path => path === dayPath(TODAY))).toHaveLength(1);
  expect(calls()[0]).toBe(dayPath(TODAY));
  // Yesterday was read moments ago, but the refresh made every copy stale.
  expect(background(TODAY)).toHaveLength(25);
  await wait(15000);
  expect(calls().filter(path => path === dayPath(TODAY))).toHaveLength(2);
});

it('the page stops asking after midnight, says why, and keeps what was typed', async () => {
  vi.setSystemTime(new Date(`${YESTERDAY}T23:59:00`));
  page();
  await wait(5000);
  const input = screen.getByRole('combobox', { name: 'Add to Breakfast' });
  fireEvent.change(input, { target: { value: 'Toast' } });
  await wait(1000);

  status = 401;
  vi.setSystemTime(new Date(`${TODAY}T00:00:05`));
  api.mockClear();
  await wait(90000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await wait(1000);
  const asked = calls();
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((path, at) => asked.indexOf(path) !== at)).toEqual([]);
  expect(asked.filter(path => path.includes('catalog/suggest?bucket='))).toEqual([]);
  expect(asked.filter(path => /health\/day\?/.test(path) && ![dayPath(YESTERDAY), dayPath(TODAY)].includes(path))).toEqual([]);
  expect(screen.getByText(/You are not signed in|Sign-in needed/)).toBeTruthy();

  status = null;
  api.mockClear();
  await act(async () => { setToken('signed-in'); });
  await wait(3000);
  expect(calls().filter(path => path === dayPath(TODAY))).toHaveLength(1);
  expect(background(TODAY).length).toBe(25);
  expect(screen.queryByText(/You are not signed in|Sign-in needed/)).toBeNull();

  // Yesterday's draft is still there, and nothing was written at any point.
  fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
  await wait(1000);
  expect(screen.getByRole('combobox', { name: 'Add to Breakfast' }).value).toBe('Toast');
  expect(writes).toEqual([]);
});

it('says that a sign-in is needed over a day that stays on screen with its draft, and Retry asks once', async () => {
  page();
  await wait(5000);
  fireEvent.change(screen.getByRole('combobox', { name: 'Add to Breakfast' }), { target: { value: 'Toast' } });
  await wait(1000);
  status = 401;
  await wait(16000);
  const notice = screen.getByRole('button', { name: /Sign-in needed/ });
  expect(screen.getByRole('combobox', { name: 'Add to Breakfast' }).value).toBe('Toast');
  api.mockClear();
  fireEvent.click(notice);
  await wait(60000);
  expect(calls().filter(path => path === dayPath(YESTERDAY))).toHaveLength(1);
  expect(background(YESTERDAY)).toEqual([]);
  expect(screen.getByRole('combobox', { name: 'Add to Breakfast' }).value).toBe('Toast');
});

it('a server failure keeps the 15 second retry, without the prefetch', async () => {
  status = 500;
  page();
  await wait(61000);
  expect(calls().filter(path => path === dayPath(YESTERDAY)).length).toBeGreaterThanOrEqual(4);
  expect(background(YESTERDAY)).toEqual([]);
  status = null;
  api.mockClear();
  await wait(17000);
  expect(background(YESTERDAY)).toHaveLength(25);
});

it('a day painted from a saved copy waits for the server before it warms the others', async () => {
  primeApiResource(dayPath(YESTERDAY), { items: [], budget: BUDGET, revision: 1 });
  status = 401;
  hooks(YESTERDAY);
  await wait(60000);
  expect(calls()).toEqual([dayPath(YESTERDAY)]);
});

it('a session that ends while the page is hidden costs one read on return', async () => {
  const view = hooks(YESTERDAY);
  await wait(3000);
  await show('hidden');
  status = 401;
  api.mockClear();
  await show('visible');
  await wait(60000);
  expect(calls()).toEqual([dayPath(YESTERDAY)]);

  // Signed in from another tab: the page is hidden then, and asks when it is seen again.
  await show('hidden');
  status = null;
  api.mockClear();
  await act(async () => { setToken('signed-in'); });
  await wait(1000);
  expect(calls()).toEqual([]);
  await show('visible');
  await wait(3000);
  expect(calls().filter(path => path === dayPath(YESTERDAY))).toHaveLength(1);
  expect(background(YESTERDAY)).toHaveLength(25);
  view.unmount();
});

it('a sign-in on a hidden page while a read is on its way asks once, on return', async () => {
  hooks(YESTERDAY);
  await wait(3000);
  status = 401;
  // Leave with a read on its way for the old session.
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  visibility.mockReturnValue('hidden');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  status = null;
  api.mockClear();
  await act(async () => { setToken('signed-in'); });
  await wait(1000);
  expect(calls()).toEqual([]);
  await show('visible');
  await wait(3000);
  expect(calls().filter(path => path === dayPath(YESTERDAY))).toHaveLength(1);
  expect(background(YESTERDAY)).toHaveLength(25);
  // The refusal that landed late does not end the timer.
  await wait(15000);
  expect(calls().filter(path => path === dayPath(YESTERDAY))).toHaveLength(2);
});

it('a sign-in during the refused read is not missed', async () => {
  status = 401;
  const view = hooks(YESTERDAY);
  await wait(5);
  status = null;
  api.mockClear();
  await act(async () => { setToken('signed-in'); });
  await wait(1000);
  expect(calls().filter(path => path === dayPath(YESTERDAY))).toHaveLength(1);
  expect(view.result.current).toMatchObject({ ready: true, signInNeeded: false, error: null });
});

it('the review questions stop and resume the same way', async () => {
  status = 401;
  const view = renderHook(() => useCleanup());
  await wait(60000);
  expect(api).toHaveBeenCalledTimes(1);
  status = null;
  await act(async () => { setToken('signed-in'); });
  await wait(1000);
  expect(api).toHaveBeenCalledTimes(2);
  expect(view.result.current.error).toBeNull();
  await wait(15000);
  expect(api).toHaveBeenCalledTimes(3);
});
