import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearToken, setSessionUser, setToken } from '../auth.js';
import { DaysideAPI } from '../api.mjs';
import {
  flushApiResourcePersistence, peekApiResource, prefetchApiResources, primeApiResource, readApiResource,
  registerResourcePersistence, resetApiResourceCache, useApiResource,
} from './useApiResource.js';

vi.mock('../api.mjs', () => ({ DaysideAPI: vi.fn() }));
const path = '/profile';

beforeEach(() => {
  DaysideAPI.mockReset();
  resetApiResourceCache();
  setSessionUser({ sub: 'first', hid: 'home' });
});
afterEach(() => { clearToken(); setSessionUser(null); });

for (const swr of [false, true]) {
  it.each(['success', 'empty', 'refused', 'rejected'])('isolates late %s across a token replacement, swr=' + swr, async kind => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    DaysideAPI.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    setToken('first');
    const read = () => useApiResource(path, { swr });
    const old = renderHook(read);
    old.unmount();
    setToken('second');
    const current = renderHook(read);
    const peer = renderHook(read);
    expect(DaysideAPI).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (kind === 'success') first.resolve({ previous: true });
      if (kind === 'empty') first.resolve(null);
      if (kind === 'refused') first.reject({ status: 403 });
      if (kind === 'rejected') first.reject(new Error('offline'));
    });
    expect(current.result.current).toMatchObject({ loading: true, hasResult: false, error: null });
    await act(async () => second.resolve({ current: true }));
    expect(peer.result.current.data).toEqual({ current: true });
    expect(current.result.current.data).toEqual(peer.result.current.data);
  });
}

it('keeps same-account freshness and retires a mounted refresh when only the household changes', async () => {
  const late = Promise.withResolvers();
  const next = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise);
  primeApiResource(path, 'known');
  const view = renderHook(() => useApiResource(path, { swr: true, freshMs: 60000 }));
  act(() => setSessionUser({ sub: 'first', hid: 'home' }));
  expect(view.result.current.data).toBe('known');
  expect(DaysideAPI).not.toHaveBeenCalled();
  let waiting;
  act(() => { waiting = view.result.current.refresh({ followSuperseding: true }); });
  const aborted = expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  act(() => setSessionUser({ sub: 'first', hid: 'other' }));
  expect(view.result.current).toMatchObject({ loading: true, hasResult: false, error: null });
  await aborted;
  await act(async () => next.resolve('next'));
  await act(async () => late.resolve('late'));
  expect(view.result.current.data).toBe('next');
  expect(peekApiResource(path)).toBe('next');
});

it('retires prefetch and imperative followers, even after returning to the first account', async () => {
  const late = Promise.withResolvers();
  const next = Promise.withResolvers();
  const onDone = vi.fn();
  DaysideAPI.mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise);
  prefetchApiResources([path], { onDone });
  const waiting = readApiResource(path, { followSuperseding: true });
  setSessionUser(null);
  setSessionUser({ sub: 'first', hid: 'home' });
  const current = readApiResource(path);
  expect(DaysideAPI).toHaveBeenCalledTimes(2);
  next.resolve('next');
  expect(await current).toBe('next');
  late.resolve('late');
  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  expect(onDone).not.toHaveBeenCalled();
  expect(peekApiResource(path)).toBe('next');
});

it('ignores an old disk restore when the signed-in account changes', async () => {
  const disk = Promise.withResolvers();
  const scope = registerResourcePersistence({ prefixes: [path], store: { load: () => disk.promise } });
  try {
    setSessionUser({ sub: 'other', hid: 'home' });
    disk.resolve({ owner: 'first', entries: [{ path, value: 'previous' }] });
    expect(await scope.ready).toBe(0);
    expect(peekApiResource(path)).toBeUndefined();
  } finally { scope.dispose(); }
});

it('drops queued writes and requires a new store claim before resuming persistence', async () => {
  const store = { load: async () => null, claimOwner: vi.fn(), put: vi.fn() };
  const scope = registerResourcePersistence({ prefixes: [path], store, owner: 'first' });
  try {
    await scope.ready;
    primeApiResource(path, 'queued');
    setSessionUser({ sub: 'second', hid: 'home' });
    flushApiResourcePersistence();
    primeApiResource(path, 'unconfirmed');
    flushApiResourcePersistence();
    expect(store.put).not.toHaveBeenCalled();
    scope.setOwner('second');
    primeApiResource(path, 'confirmed');
    flushApiResourcePersistence();
    expect(store.put).toHaveBeenCalledExactlyOnceWith(path, 'confirmed', expect.any(Number), 'second');
  } finally { scope.dispose(); }
});

it('keeps a current token warm and drops a cached result before a storage-driven remount', async () => {
  setToken('fixture');
  primeApiResource(path, 'known');
  setToken('fixture');
  expect(peekApiResource(path)).toBe('known');
  localStorage.setItem('ds_token', 'replacement');
  window.dispatchEvent(new StorageEvent('storage', { key: 'ds_token', storageArea: localStorage }));
  expect(peekApiResource(path)).toBeUndefined();
  const next = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(next.promise);
  const renders = [];
  renderHook(() => {
    const result = useApiResource(path, { swr: true, freshMs: 60000 });
    renders.push(result.data);
  });
  expect(renders[0]).toBeNull();
  await act(async () => next.resolve('next'));
  expect(renders.at(-1)).toBe('next');
  expect(renders).not.toContain('known');
});

it('keeps a late store private until a matching claim without replacing the live context', async () => {
  setSessionUser({ sub: 'second', hid: 'home' });
  const context = 'api/v1/health/context';
  const day = 'api/v1/health/day';
  const store = { load: async () => ({ owner: 'first', entries: [
    { path: context, value: { units: { mass: 'kg' } } }, { path: day, value: 'disk day' },
  ] }), claimOwner: vi.fn() };
  const scope = registerResourcePersistence({ prefixes: ['api/v1/health/'], store });
  const held = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(held.promise);
  try {
    await scope.ready;
    const view = renderHook(() => useApiResource(context, { swr: true }));
    expect(view.result.current).toMatchObject({ loading: true, data: null, hasResult: false });
    expect(peekApiResource(day)).toBeUndefined();
    await act(async () => held.resolve({ units: { mass: 'lb' } }));
    view.unmount();
    scope.setOwner('second');
    expect(peekApiResource(day)).toBeUndefined();
    expect(store.claimOwner).toHaveBeenCalledWith('second');
  } finally { scope.dispose(); }
});

it('restores only missing entries on matching confirmation and drops staged entries on session change', async () => {
  const store = { load: async () => ({ owner: 'first', entries: [
    { path, value: 'old' }, { path: path + '/day', value: 'warm' },
  ] }) };
  for (const change of [false, true]) {
    const scope = registerResourcePersistence({ prefixes: [path], store });
    try {
      await scope.ready;
      expect(peekApiResource(path)).toBeUndefined();
      if (change) setSessionUser({ sub: 'other' });
      primeApiResource(path, 'live');
      scope.setOwner('first');
      expect(peekApiResource(path)).toBe('live');
      expect(peekApiResource(path + '/day')).toBe(change ? undefined : 'warm');
    } finally { scope.dispose(); }
  }
});
