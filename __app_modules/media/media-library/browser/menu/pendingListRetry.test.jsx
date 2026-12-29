import React from 'react';
import { render, act } from '@testing-library/react';
import { it, expect, vi, beforeEach } from 'vitest';

const warn = vi.fn();
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({ getLogger: () => ({ warn, info: vi.fn() }) }));
import { usePendingListRetry, PENDING_LIST_RETRY_MS, PENDING_LIST_PATIENCE_MS, PENDING_LIST_SLOW_RETRY_MS } from './pendingListRetry.js';

beforeEach(() => { warn.mockClear(); vi.useRealTimers(); });

function Probe(props) { usePendingListRetry(props); return null; }

it('waits about ten minutes on the fast backoff, then asks every five minutes', () => {
  expect(PENDING_LIST_RETRY_MS).toEqual([5000, 15000, 30000]);
  expect(PENDING_LIST_PATIENCE_MS).toBe(10 * 60 * 1000);
  expect(PENDING_LIST_SLOW_RETRY_MS).toBe(5 * 60 * 1000);
});

it('backs off to the slow pace for a list that never arrives, and warns once', async () => {
  vi.useFakeTimers();
  const pending = { pendingList: true };
  const reload = vi.fn(async () => null);
  render(<Probe pending={pending} reload={reload} onArrived={() => {}} delaysMs={[1000]} patienceMs={10000} slowDelayMs={60000} />);
  for (let i = 0; i < 10; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(reload).toHaveBeenCalledTimes(10);
  // Patience is spent: the next ask waits the slow delay.
  await act(async () => { await vi.advanceTimersByTimeAsync(59000); });
  expect(reload).toHaveBeenCalledTimes(10);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(reload).toHaveBeenCalledTimes(11);
  for (let i = 0; i < 2; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(reload).toHaveBeenCalledTimes(13);
  expect(warn.mock.calls.filter(([event]) => event === 'menu.pending_list.still_pending')).toHaveLength(1);
});

it('keeps its patience across a pause (an activity on top) for the same list', async () => {
  vi.useFakeTimers();
  const pending = { pendingList: true };
  const reload = vi.fn(async () => null);
  const view = render(<Probe pending={pending} reload={reload} onArrived={() => {}} delaysMs={[1000]} patienceMs={3000} slowDelayMs={60000} />);
  for (let i = 0; i < 3; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  view.rerender(<Probe pending={null} reload={reload} onArrived={() => {}} delaysMs={[1000]} patienceMs={3000} slowDelayMs={60000} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(reload).toHaveBeenCalledTimes(3);
  view.rerender(<Probe pending={pending} reload={reload} onArrived={() => {}} delaysMs={[1000]} patienceMs={3000} slowDelayMs={60000} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(reload).toHaveBeenCalledTimes(3);
});

it('hands an arrived list over, and a failed ask is logged and asked again', async () => {
  vi.useFakeTimers();
  const pending = { pendingList: true };
  const arrived = { title: 'Tonight' };
  const reload = vi.fn().mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'offline' })).mockResolvedValueOnce(arrived);
  const onArrived = vi.fn();
  render(<Probe pending={pending} reload={reload} onArrived={onArrived} delaysMs={[1000]} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(warn).toHaveBeenCalledWith('menu.pending_list.retry_failed', { code: 'offline' });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(onArrived).toHaveBeenCalledWith(arrived, 2);
});
