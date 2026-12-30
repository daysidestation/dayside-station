// What a mounted reader of a shelf is told when the person changes, and when a read never answers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args) }));
vi.mock("../logging/mediaLog.js", () => { const log = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) }); return { default: log, mediaLog: log }; });
import { notifySessionChange } from '@/lib/auth.js';
import { READ_WAIT_MS } from '../fleet/useConnection.js';
import { resetShelfSummaries, useShelfRows, useShelfSummaries } from './shelfSummaries.js';

const URL = 'api/v1/list/a/b?take=50';
const rows = (title) => ({ items: [{ id: 'a:1', title }], total: 1 });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

beforeEach(() => { apiMock.mockReset(); resetShelfSummaries(); });
afterEach(() => { vi.useRealTimers(); });

describe('another person at the same page', () => {
  it('during a read: the shelf is read again, and only that answer is shown', async () => {
    const answers = [];
    apiMock.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const { result } = renderHook(() => useShelfRows(URL));
    await settle();
    act(() => notifySessionChange());
    await settle();
    expect(answers).toHaveLength(2);
    answers[0](rows('theirs'));
    await settle();
    expect(result.current).toMatchObject({ settled: false, items: null });
    answers[1](rows('mine'));
    await settle();
    expect(result.current).toMatchObject({ settled: true, items: [expect.objectContaining({ title: 'mine' })] });
  });

  it('after a read: the rows leave at once, before the new answer', async () => {
    apiMock.mockResolvedValue(rows('theirs'));
    const { result } = renderHook(() => useShelfRows(URL));
    await settle();
    expect(result.current.items).toHaveLength(1);
    let answer;
    apiMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    act(() => notifySessionChange());
    await settle();
    expect(result.current).toMatchObject({ settled: false, items: null });
    answer({ items: [], total: 0 });
    await settle();
    expect(result.current).toMatchObject({ settled: true, items: [] });
  });

  it('the counts and titles of a page of shelves leave with them', async () => {
    apiMock.mockResolvedValue(rows('theirs'));
    const shelves = [{ id: 'plex:', title: 'Films' }];
    const { result } = renderHook(() => useShelfSummaries(shelves));
    await settle();
    expect(result.current['plex:'].total).toBe(1);
    let answer;
    apiMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    act(() => notifySessionChange());
    await settle();
    expect(result.current['plex:']).toBeUndefined();
    answer(rows('mine'));
    await settle();
    expect(result.current['plex:'].samples).toEqual(['Mine']);
  });
});

it('a read that never answers fails, and lets the shelves behind it be read', async () => {
  vi.useFakeTimers();
  apiMock.mockImplementation(() => new Promise(() => {}));
  const { result } = renderHook(() => Array.from({ length: 7 }, (_, i) => useShelfRows(`${URL}&n=${i}`)));
  await settle();
  expect(apiMock).toHaveBeenCalledTimes(6);
  await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
  await settle();
  expect(result.current[0]).toMatchObject({ settled: true, error: true, data: null });
  expect(apiMock).toHaveBeenCalledTimes(7);
  apiMock.mockResolvedValue(rows('late'));
  act(() => result.current[0].reload());
  await settle();
  expect(result.current[0].items).toHaveLength(1);
});

it('an answer after the time is up replaces the failure, but never a newer answer', async () => {
  vi.useFakeTimers();
  const answers = [];
  apiMock.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  const { result } = renderHook(() => useShelfRows(URL));
  await settle();
  await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
  await settle();
  expect(result.current.error).toBe(true);
  answers[0](rows('late'));
  await settle();
  expect(result.current).toMatchObject({ settled: true, items: [expect.objectContaining({ title: 'late' })] });

  const other = renderHook(() => useShelfRows(`${URL}&n=1`));
  await settle();
  await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
  await settle();
  act(() => other.result.current.reload());
  await settle();
  answers[2](rows('new'));
  await settle();
  answers[1](rows('old'));
  await settle();
  expect(other.result.current.items[0].title).toBe('new');
});
