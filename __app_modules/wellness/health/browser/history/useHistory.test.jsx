import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import {
  invalidateApiResources, peekApiResource, registerResourcePersistence, resetApiResourceCache,
} from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { pollHealthResources, refreshHealthResources } from '../healthResources.js';
import { useHistory } from './useHistory.js';

const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));

const archive = 'api/v1/health/budget/range?view=timeline';
const weight = 'api/v1/health/weight';
const recent = 'api/v1/health/budget/range?from=2024-02-01&to=2024-03-01';
const props = { active: true, expanded: true, today: '2024-03-01', asOf: '2024-03-01' };
const calls = path => api.mock.calls.filter(([key]) => key === path).length;

beforeEach(() => {
  resetApiResourceCache();
  api.mockReset().mockImplementation(async path => ({ path }));
});
afterEach(cleanup);

it('loads only active data, excludes the archive from polling and reloads once per invalidation', async () => {
  const { result, rerender } = renderHook(useHistory, { initialProps: { ...props, active: false } });
  expect(api).not.toHaveBeenCalled();
  rerender({ ...props, expanded: false });
  await waitFor(() => expect(result.current.recent.data?.path).toBe(recent));
  expect(result.current.weights.data.path).toBe(weight);
  expect(calls(archive)).toBe(0);
  rerender(props);
  await waitFor(() => expect(result.current.timeline.data?.path).toBe(archive));
  expect(peekApiResource(archive)).toBeUndefined();
  await act(async () => pollHealthResources());
  expect(calls(recent)).toBe(2);
  expect(calls(archive)).toBe(1);
  await act(async () => refreshHealthResources());
  expect(calls(archive)).toBe(2);
  await act(async () => invalidateApiResources(path => path.startsWith('api/v1/health/budget/range?')));
  expect(calls(archive)).toBe(3);
  rerender({ ...props, today: '2024-03-02' });
  await waitFor(() => expect(calls(archive)).toBe(4));
});

it('can retry a failed archive independently of the diary', async () => {
  api.mockImplementation(async path => {
    if (path === archive && calls(path) === 1) throw new Error('denied');
    return { path };
  });
  const { result } = renderHook(useHistory, { initialProps: props });
  await waitFor(() => expect(result.current.timeline.error).toBeTruthy());
  expect(result.current.recent.data.path).toBe(recent);
  await act(async () => result.current.retry());
  expect(result.current.timeline.data.path).toBe(archive);
  expect(calls(recent)).toBe(1);
});

it('discards delayed replies after an owner change', async () => {
  const scope = registerResourcePersistence({
    prefixes: ['api/v1/health/'], owner: 'A', store: { load: async () => null, claimOwner: vi.fn(), put: vi.fn() },
  });
  await scope.ready;
  try {
    const pending = [];
    api.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    const { result, unmount } = renderHook(useHistory, { initialProps: props });
    expect(pending).toHaveLength(3);
    api.mockResolvedValue({ owner: 'B' });
    await act(async () => { scope.setOwner('B'); });
    await act(async () => pending.forEach(resolve => resolve({ owner: 'A' })));
    for (const key of ['recent', 'weights', 'timeline']) expect(result.current[key].data.owner).toBe('B');
    unmount();
  } finally {
    scope.dispose();
  }
});

it('hides previous dates immediately and ignores out-of-order paging', async () => {
  let finish;
  api.mockImplementation(path => path.endsWith('to=2024-02-29')
    ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ path }));
  const { result, rerender } = renderHook(useHistory, { initialProps: props });
  await waitFor(() => expect(result.current.recent.data?.path).toBe(recent));
  rerender({ ...props, asOf: '2024-02-29' });
  expect(result.current.recent.data).toBeNull();
  rerender({ ...props, asOf: '2024-02-28' });
  await waitFor(() => expect(result.current.recent.data?.path).toContain('to=2024-02-28'));
  await act(async () => finish({ path: 'stale' }));
  expect(result.current.recent.data.path).toContain('to=2024-02-28');
  expect(calls(archive)).toBe(1);
});

it('starts a new archive read at midnight even when yesterday is still pending', async () => {
  const pending = [];
  api.mockImplementation(path => path === archive
    ? new Promise(resolve => pending.push(resolve)) : Promise.resolve({ path }));
  const { result, rerender } = renderHook(useHistory, { initialProps: props });
  expect(pending).toHaveLength(1);
  rerender({ ...props, today: '2024-03-02' });
  expect(pending).toHaveLength(2);
  await act(async () => pending[1]({ through: '2024-03-02' }));
  expect(result.current.timeline.data.through).toBe('2024-03-02');
  await act(async () => pending[0]({ through: props.today }));
  expect(result.current.timeline.data.through).toBe('2024-03-02');
});

it('only reads the shared ranges and archives required by visible tiles', async () => {
  const date = '2026-12-26';
  const options = { active: true, expanded: false, today: date, asOf: date, week: '2026-12-27' };
  const { rerender } = renderHook(useHistory, { initialProps: { ...options, needs: {} } });
  expect(api).not.toHaveBeenCalled();
  rerender({ ...options, needs: { recent: true } });
  await waitFor(() => expect(calls('api/v1/health/budget/range?from=2026-10-29&to=2026-12-26')).toBe(1));
  expect(api).toHaveBeenCalledTimes(1);
  rerender({ ...options, needs: { weight: true, exerciseArchive: true } });
  await waitFor(() => expect(calls('api/v1/health/workouts?view=timeline&through=2026-12-26')).toBe(1));
  expect(calls('api/v1/health/weight?view=timeline&through=2026-12-26')).toBe(1);
  expect(api).toHaveBeenCalledTimes(3);
});
