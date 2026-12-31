import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import { notifySessionChange, setSessionUser } from '@/lib/auth.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { LifeUserContext } from './useLifeUser.js';
import { useTrackingSources } from './useTrackingSources.js';

vi.mock('@/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));

const today = '2026-12-29';
const both = { exercise: true, entropy: true, today };
const school = { school: true, today };
const context = 'api/v1/health/context';
const timeline = 'api/v1/health/workouts?view=timeline';
const report = 'api/v1/entropy';
const row = { id: 'fitness', name: 'Fitness', value: 0, label: 'Today', status: 'green' };

let username;
let featuresOff;
function mount(initialProps = both) {
  return renderHook(useTrackingSources, {
    initialProps,
    wrapper: ({ children }) => <PublicAuthContext.Provider value={{ featuresOff }}>
      <LifeUserContext.Provider value={{ username }}>{children}</LifeUserContext.Provider>
    </PublicAuthContext.Provider>,
  });
}
beforeEach(() => {
  username = 'reader';
  featuresOff = [];
  setSessionUser({ sub: username });
});
afterEach(() => {
  setSessionUser(null);
  DaysideAPI.mockReset();
});

it('reads only requested sources for the signed-in member and respects install switches', () => {
  const { result, rerender } = mount({ today });
  expect(result.current.own).toBe(true);
  expect(result.current.exercise).toMatchObject({ available: true, loading: false, error: null });
  expect(result.current.entropy).toMatchObject({ available: true, loading: false, error: null });
  expect(result.current.school).toMatchObject({ available: true, loading: false, error: null });
  featuresOff = [{ id: 'school' }];
  rerender(school);
  expect(result.current.school).toMatchObject({ available: false, loading: false, error: 'School materials unavailable' });
  featuresOff = [{ id: 'health' }, { id: 'entropy' }];
  rerender(both);
  expect(result.current.exercise).toMatchObject({ available: false, loading: false, error: 'Exercise unavailable' });
  expect(result.current.entropy).toMatchObject({ available: false, loading: false, error: 'Reminders unavailable' });
  featuresOff = [{ id: 'health' }];
  rerender({ today });
  expect(result.current.exercise).toMatchObject({ available: false, error: null });
  expect(result.current.entropy.available).toBe(true);
  featuresOff = [];
  username = 'other';
  rerender({ ...both, school: true });
  expect(result.current.own).toBe(false);
  expect(result.current.school).toMatchObject({ available: false, error: 'School materials unavailable' });
  expect(result.current.exercise).toMatchObject({ available: false, error: 'Exercise unavailable' });
  expect(result.current.entropy).toMatchObject({ available: false, error: 'Reminders unavailable' });
  setSessionUser(null);
  rerender(both);
  expect(result.current.entropy.items).toEqual([]);
  expect(DaysideAPI).not.toHaveBeenCalled();
});

it.each([0, 35, null])('shows Health’s total for today (%s) without counting another date', async minutes => {
  DaysideAPI.mockResolvedValueOnce({ userId: username })
    .mockResolvedValueOnce({ metric: 'minutes', recent: [{ date: '2026-12-28', minutes: 67 }, { date: today, minutes }] });
  const { result } = mount({ exercise: true, today });
  await waitFor(() => expect(result.current.exercise.loading).toBe(false));
  expect(result.current.exercise).toEqual({ value: minutes, minutes, date: minutes === null ? null : today, available: true, error: null, loading: false });
  expect(DaysideAPI.mock.calls.map(([path, , method]) => [path, method])).toEqual([[context, 'GET'], [timeline, 'GET']]);
});

it('shows only safe personal reminder fields and treats failed or absent readings as unknown', async () => {
  DaysideAPI.mockResolvedValueOnce({ username, items: [
    { ...row, url: 'https://example.org/', icon: 'shoe', weight: 99 },
    { ...row, id: 'inbox', status: 'yellow', value: '7', label: '7' },
    { ...row, id: 'error', value: -1, label: '-1 days ago' },
    { ...row, id: 'missing', value: 999, status: 'red' },
    row, null, {},
  ] });
  const { result } = mount({ entropy: true, today });
  await waitFor(() => expect(result.current.entropy.loading).toBe(false));
  expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual([report]);
  expect(result.current.entropy.items).toEqual([
    { ...row, met: true }, { ...row, id: 'inbox', value: 7, label: '7', status: 'yellow', met: false },
    ...['error', 'missing'].map(id => ({ ...row, id, value: null, label: 'No data', status: 'unknown', met: false })),
  ]);
});

const current = { periodId: 'term-1', startsAt: '2000-01-01T00:00:00Z', endsAt: '2099-01-01T00:00:00Z' };
const previous = { periodId: 'term-0', startsAt: '1999-01-01T00:00:00Z', endsAt: current.startsAt };

it('uses the current learner report and projects material units only, with stable ids and no grades', async () => {
  DaysideAPI.mockResolvedValueOnce([previous, current]).mockResolvedValueOnce({
    learnerId: username, period: current, courses: [{ coursePercent: 96 }], materials: [
      { materialId: 'music', label: 'Listening', unitsDone: 2, unitTotal: 5 },
      { materialId: 'math', unitsDone: 3, unitTotal: 3 },
      { materialId: 'books', unitsDone: 0, unitTotal: 0 },
      { materialId: 'music', unitsDone: 9, unitTotal: 10 }, null, {},
    ],
  });
  const { result } = mount(school);
  await waitFor(() => expect(result.current.school.loading).toBe(false));
  expect(result.current.school).toEqual({ available: true, error: null, loading: false, items: [
    { id: 'music', name: 'Listening', label: '2 of 5 units', progress: 0.4, met: false },
    { id: 'math', name: 'math', label: '3 of 3 units', progress: 1, met: true },
    { id: 'books', name: 'books', label: 'No data', progress: null, met: false },
  ] });
  expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual([
    'api/v1/school/periods', 'api/v1/school/report-card?learnerId=reader&periodId=term-1',
  ]);
});

it('never guesses a reporting period between terms', async () => {
  DaysideAPI.mockResolvedValueOnce([previous]);
  const { result } = mount(school);
  await waitFor(() => expect(result.current.school.loading).toBe(false));
  expect(result.current.school).toMatchObject({ error: null, items: [] });
  expect(DaysideAPI).toHaveBeenCalledTimes(1);
});

it.each([['other', current], ['reader', previous]])('rejects a school report for another learner or term', async (learnerId, period) => {
  DaysideAPI.mockResolvedValueOnce([current]).mockResolvedValueOnce({
    learnerId, period, materials: [{ materialId: 'math', unitsDone: 2, unitTotal: 3 }],
  });
  const { result } = mount(school);
  await waitFor(() => expect(result.current.school.loading).toBe(false));
  expect(result.current.school).toMatchObject({ error: 'School materials unavailable', items: [] });
});

it('rejects a mismatched report and never requests exercise without matching Health context', async () => {
  DaysideAPI.mockImplementation(async path => path === context ? { userId: 'head' } : { username: 'head', items: [row] });
  const { result } = mount();
  await waitFor(() => expect(result.current.exercise.error).toBeTruthy());
  expect(result.current.entropy.error).toBeTruthy();
  expect(result.current.entropy.items).toEqual([]);
  expect(DaysideAPI.mock.calls.map(([path]) => path)).not.toContain(timeline);
});

it('conceals the last reading on sign-out and aborts the response of a retired member', async () => {
  let finish;
  let signal;
  DaysideAPI.mockImplementation(async (path, _, method, options) => {
    if (path === context) return { userId: username };
    if (path === report) return { username, items: [row] };
    signal = options.signal;
    return new Promise(resolve => { finish = resolve; });
  });
  const { result } = mount();
  await waitFor(() => expect(result.current.entropy.items).toHaveLength(1));
  act(() => { setSessionUser(null); notifySessionChange(); });
  expect(signal.aborted).toBe(true);
  expect(result.current.own).toBe(false);
  expect(result.current.entropy.items).toEqual([]);
  await act(async () => finish({ recent: [{ date: today, minutes: 12 }] }));
  expect(result.current.exercise.minutes).toBeNull();
});

it('discards late responses across dates and keeps raw request failures private', async () => {
  let finish;
  DaysideAPI.mockResolvedValueOnce({ userId: username })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockRejectedValueOnce(new Error('private failure'));
  const { result, rerender } = mount({ exercise: true, today });
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  rerender({ exercise: true, today: '2026-12-30' });
  await waitFor(() => expect(result.current.exercise.error).toBe('Exercise unavailable'));
  await act(async () => finish({ recent: [{ date: today, minutes: 12 }] }));
  expect(result.current.exercise.minutes).toBeNull();
  expect(result.current.exercise.error).toBe('Exercise unavailable');
});

it('keeps the same reading on transient refresh failures, retries it and clears it on loss of access', async () => {
  DaysideAPI.mockResolvedValueOnce({ username, items: [row] })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ username, items: [{ ...row, value: 2 }] })
    .mockRejectedValueOnce(Object.assign(new Error(), { status: 403 }));
  const { result } = mount({ entropy: true, today });
  await waitFor(() => expect(result.current.entropy.items).toHaveLength(1));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(result.current.entropy).toMatchObject({ refreshFailed: true, loading: false, error: null, items: [{ value: 0 }] });
  await act(() => result.current.entropy.retry());
  expect(result.current.entropy.items[0].value).toBe(2);
  expect(result.current.entropy.refreshFailed).toBeFalsy();
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(result.current.entropy).toMatchObject({ items: [], error: 'Reminders unavailable' });
});
