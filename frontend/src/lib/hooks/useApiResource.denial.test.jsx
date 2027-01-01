import { beforeEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DaysideAPI } from '../api.mjs';
import {
  flushApiResourcePersistence, peekApiResource, prefetchApiResources, primeApiResource,
  readApiResource, registerResourcePersistence, resetApiResourceCache, useApiResource,
} from './useApiResource.js';

vi.mock('../api.mjs', () => ({ DaysideAPI: vi.fn() }));
const path = '/private/plan';
const other = '/private/other';

beforeEach(() => {
  resetApiResourceCache();
  DaysideAPI.mockReset();
  primeApiResource(path, 'known');
  primeApiResource(other, 'other');
});

it.each([{ status: 401 }, { status: 403 }, { body: { code: 'forbidden' } }, { code: 'unauthenticated' }])(
  'forgets a refused read %j across peers, disable, re-entry and a late success', async denial => {
    const old = Promise.withResolvers();
    const current = Promise.withResolvers();
    const retry = Promise.withResolvers();
    DaysideAPI.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise).mockReturnValue(retry.promise);
    const peer = renderHook(() => useApiResource(path, { swr: true }));
    const inactive = renderHook(enabled => useApiResource(path, { swr: true, enabled }), { initialProps: false });
    const paused = renderHook(key => useApiResource(key, { swr: true }), { initialProps: path });
    paused.rerender(null);
    const owner = renderHook(() => useApiResource(path, { swr: true, clearDataOnError: true }));
    let waiter;
    act(() => { waiter = owner.result.current.refresh().catch(e => e); });
    expect(peer.result.current.data).toBe('known');
    await act(async () => current.reject(denial));
    expect(await waiter).toBe(denial);
    expect(peekApiResource(path)).toBeUndefined();
    expect(peekApiResource(other)).toBe('other');
    for (const view of [owner, peer, inactive]) expect(view.result.current.hasResult).toBe(false);
    act(() => owner.result.current.reload());
    inactive.rerender(true);
    paused.rerender(path);
    const entrant = renderHook(() => useApiResource(path, { swr: true }));
    await act(async () => old.resolve('late'));
    for (const view of [owner, peer, inactive, paused, entrant]) {
      expect(view.result.current).toMatchObject({ data: null, hasResult: false, loading: true });
    }
    await act(async () => retry.resolve('healthy'));
    expect(peer.result.current.data).toBe('healthy');
  });

it('keeps a local clear policy local through a 503', async () => {
  const response = Promise.withResolvers();
  DaysideAPI.mockReturnValue(response.promise);
  const strict = renderHook(() => useApiResource(path, { swr: true, clearDataOnError: true, retryTransient: false }));
  const peer = renderHook(() => useApiResource(path, { swr: true, retryTransient: false }));
  await act(async () => response.reject({ status: 503, transient: true }));
  expect(strict.result.current.data).toBeNull();
  expect(peer.result.current.data).toBe('known');
  expect(peekApiResource(path)).toBe('known');
});

it.each(['pending', 'staged', 'confirmed'])('drops %s disk data on a refused warm read', async phase => {
  const load = Promise.withResolvers();
  const store = { load: () => load.promise, remove: vi.fn(), put: vi.fn() };
  const scope = registerResourcePersistence({ store, prefixes: ['/private/'] });
  const restore = () => load.resolve({ owner: 'owner', entries: [{ path, value: 'disk' }, { path: other, value: 'other' }] });
  try {
    if (phase !== 'pending') { restore(); await scope.ready; }
    if (phase === 'confirmed') {
      scope.setOwner('owner');
      primeApiResource(path, 'queued');
    }
    DaysideAPI.mockRejectedValue({ status: 403 });
    await expect(readApiResource(path, { freshMs: 0 })).rejects.toMatchObject({ status: 403 });
    restore();
    await scope.ready;
    scope.setOwner('owner');
    flushApiResourcePersistence();
    expect(peekApiResource(path)).toBeUndefined();
    expect(peekApiResource(other)).toBe('other');
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(path, 'owner');
    expect(store.put).not.toHaveBeenCalled();
  } finally { scope.dispose(); }
});

it('revokes an unmounted snapshot when prefetch is refused', async () => {
  const ready = Promise.withResolvers();
  DaysideAPI.mockRejectedValue({ status: 401 });
  primeApiResource(path, 'old');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61000);
  try {
    prefetchApiResources([path], { onIdle: ready.resolve });
    await ready.promise;
    expect(peekApiResource(path)).toBeUndefined();
  } finally { vi.restoreAllMocks(); }
});

it('treats an explicit failure envelope as refusal while allowing ordinary data fields', async () => {
  const record = { code: 'forbidden', status: 403 };
  DaysideAPI.mockResolvedValueOnce(record).mockResolvedValueOnce({ ok: false, status: 403 });
  await expect(readApiResource(path, { freshMs: 0 })).resolves.toBe(record);
  await expect(readApiResource(path, { freshMs: 0 })).rejects.toMatchObject({ status: 403 });
  expect(peekApiResource(path)).toBeUndefined();
});

it('removes a refused row when a matching claim overtakes storage load', async () => {
  const load = Promise.withResolvers();
  const store = { load: () => load.promise, remove: vi.fn(), claimOwner: vi.fn() };
  const scope = registerResourcePersistence({ store, prefixes: ['/private/'] });
  try {
    DaysideAPI.mockRejectedValue({ status: 403 });
    await expect(readApiResource(path)).rejects.toMatchObject({ status: 403 });
    scope.setOwner('owner');
    load.resolve({ owner: 'owner', entries: [{ path, value: 'disk' }] });
    await scope.ready;
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(path, 'owner');
    expect(peekApiResource(path)).toBeUndefined();
  } finally { scope.dispose(); }
});
