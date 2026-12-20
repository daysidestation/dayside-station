import { renderHook, act, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useClipDetails } from './useClipDetails.js';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });

const items = [1, 2, 1, 3, 4, 3, 5].map((n, i) => ({
  contentId: 'plex:' + n + '#' + i, queueItemId: i, segment: { start: i, end: i + 1 },
  surround: i < 2 ? { id: 'hall', work: n } : { clipRecording: 'plex:' + n },
}));
const queue = executionOrder => ({ items, executionOrder });
const response = n => ({ items: [{ contentId: 'plex:' + n, surround: { id: 'hall', work: n } }] });

it('uses execution order, warms each recording once and leaves the snapshot compact', async () => {
  vi.useFakeTimers();
  DaysideAPI.mockResolvedValueOnce(response(4)).mockResolvedValueOnce(response(3)).mockResolvedValueOnce(response(5));
  const { result, rerender } = renderHook(order => useClipDetails(queue(order), items[order[0]]),
    { initialProps: [2, 4, 3, 5, 6] });
  expect(result.current).toEqual(items[0].surround);
  expect(DaysideAPI.mock.calls.map(([url]) => url)).toEqual(['api/v1/queue/plex:4?limit=1']);
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(DaysideAPI).toHaveBeenCalledTimes(3);
  rerender([5, 6]);
  expect(result.current.work).toBe(3);
  expect(items[5].surround).toEqual({ clipRecording: 'plex:3' });
});

it('loads a cold restore immediately and ignores obsolete work after a jump', async () => {
  let finish;
  DaysideAPI.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(response(5));
  const { result, rerender } = renderHook(order => useClipDetails(queue(order), items[order[0]]),
    { initialProps: [3] });
  expect(result.current).toBeUndefined();
  await act(async () => rerender([6]));
  expect(DaysideAPI.mock.calls[0][3].signal.aborted).toBe(true);
  await act(async () => finish(response(3)));
  expect(result.current.work).toBe(5);
});

it('retries a failed warmup on demand and rejects details from a different concert', async () => {
  DaysideAPI.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response(4))
    .mockResolvedValueOnce(response(3));
  const { result, rerender } = renderHook(order => useClipDetails(queue(order), items[order[0]]),
    { initialProps: [0, 3] });
  await act(async () => rerender([3]));
  expect(result.current).toBeUndefined();
  await act(async () => rerender([5]));
  expect(result.current.work).toBe(3);
});
