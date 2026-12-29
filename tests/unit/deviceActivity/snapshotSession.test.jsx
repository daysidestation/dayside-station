// @vitest-environment dayside-dom
/** J14-B: what a view of another device may still show when the sign-in or the connection changes under a read. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDeviceSnapshot } from '../../../frontend/src/lib/deviceActivity/useDeviceSnapshot.js';
import { deviceActivityReader } from '../../../frontend/src/lib/deviceActivity/readDeviceActivity.js';
import { notifySessionChange } from '../../../frontend/src/lib/auth.js';

vi.mock('../../../frontend/src/lib/deviceActivity/readDeviceActivity.js', () => ({ deviceActivityReader: vi.fn() }));

let reads;
beforeEach(() => {
  vi.useFakeTimers();
  reads = [];
  deviceActivityReader.mockImplementation((deviceId, { signal }) => ({
    summary: since => new Promise((resolve, reject) => reads.push({ since, signal, resolve, reject })),
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });

const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const answer = (read, summary) => act(async () => { read.resolve(summary); });
const refuse = (read, status) => act(async () => { read.reject(Object.assign(new Error('refused'), { status })); });

it('J14-B: an answer asked for under the old sign-in is dropped when it arrives after the new one', async () => {
  const { result } = renderHook(() => useDeviceSnapshot('den'));
  const [slow] = reads;
  act(() => notifySessionChange());
  expect(slow.signal.aborted).toBe(true);
  expect(result.current).toEqual({ status: 'loading', summary: null });
  await answer(reads[1], { revision: 2, owner: 'new' });
  await answer(slow, { revision: 9, owner: 'old' });
  expect(result.current.summary).toEqual({ revision: 2, owner: 'new' });
  // The old read starts no follow-up of its own.
  await pass(100);
  expect(reads.slice(2).map(read => read.since)).toEqual([2]);
});

it('J14-B: a sign-in change takes the earlier answer off the view at once', async () => {
  const { result } = renderHook(() => useDeviceSnapshot('den'));
  await answer(reads[0], { revision: 1 });
  expect(result.current.status).toBe('ready');
  act(() => notifySessionChange());
  expect(result.current).toEqual({ status: 'loading', summary: null });
});

it('J14-B: a refusal clears the view and is not asked again until the sign-in changes', async () => {
  const { result } = renderHook(() => useDeviceSnapshot('den'));
  await answer(reads[0], { revision: 1 });
  await pass(100);
  await refuse(reads[1], 403);
  expect(result.current).toEqual({ status: 'denied', summary: null });
  await pass(60_000);
  expect(reads).toHaveLength(2);
  act(() => notifySessionChange());
  expect(reads).toHaveLength(3);
});

it('J14-B: a lost connection clears the view, and the reconnect starts from a whole answer', async () => {
  const { result } = renderHook(() => useDeviceSnapshot('den'));
  await answer(reads[0], { revision: 7 });
  await pass(100);
  expect(reads[1].since).toBe(7);
  await refuse(reads[1], undefined);
  expect(result.current).toEqual({ status: 'unavailable', summary: null });
  await pass(5000);
  expect(reads).toHaveLength(3);
  expect(reads[2].since).toBeUndefined();
  // The station restarted: its revisions began again, and the lower one is shown.
  await answer(reads[2], { revision: 1 });
  expect(result.current).toEqual({ status: 'ready', summary: { revision: 1 } });
});
