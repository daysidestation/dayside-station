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
  const store = { load: () => load.promise, remove: vi.fn(() => true), claimOwner: vi.fn() };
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

it.each(['before', 'after'])('keeps refused disk data hidden if a disposed load finishes %s the replacement', async order => {
  const first = Promise.withResolvers();
  const stale = { owner: 'one', entries: [{ path, value: 'refused' }, { path: other, value: 'allowed' }] };
  const rows = new Map(stale.entries.map(({ path, value }) => [path, value]));
  const store = {
    load: vi.fn(async () => ({ owner: 'one', entries: [...rows].map(([path, value]) => ({ path, value })) }))
      .mockReturnValueOnce(first.promise),
    remove: vi.fn(key => rows.delete(key)),
    put: vi.fn((key, value) => rows.set(key, value)),
  };
  const register = () => registerResourcePersistence({ store, prefixes: ['/private/'], owner: 'one' });
  const old = register();
  DaysideAPI.mockRejectedValueOnce({ status: 403 });
  await expect(readApiResource(path)).rejects.toMatchObject({ status: 403 });
  old.dispose();
  if (order === 'before') {
    first.resolve(stale);
    await old.ready;
    expect(rows.has(path)).toBe(false);
  }
  const next = register();
  try {
    await next.ready;
    expect(peekApiResource(path)).toBeUndefined();
    expect(peekApiResource(other)).toBe('allowed');
    DaysideAPI.mockResolvedValueOnce('fresh');
    await readApiResource(path);
    flushApiResourcePersistence();
    first.resolve(stale);
    await old.ready;
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(path, 'one');
    expect(rows.get(path)).toBe('fresh');
  } finally { next.dispose(); }
  const reopened = register();
  try {
    await reopened.ready;
    expect(peekApiResource(path)).toBe('fresh');
  } finally { reopened.dispose(); }
});

it('does not carry a denied disk deletion into a different owner', async () => {
  const first = Promise.withResolvers();
  const store = {
    load: vi.fn().mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ owner: 'two', entries: [{ path, value: 'new owner' }] }),
    remove: vi.fn(),
  };
  const register = owner => registerResourcePersistence({ store, prefixes: ['/private/'], owner });
  const old = register('one');
  DaysideAPI.mockRejectedValueOnce({ status: 401 });
  await expect(readApiResource(path)).rejects.toMatchObject({ status: 401 });
  old.dispose();
  const next = register('two');
  try {
    await next.ready;
    first.resolve({ owner: 'one', entries: [{ path, value: 'old owner' }] });
    await old.ready;
    expect(peekApiResource(path)).toBe('new owner');
    expect(store.remove).not.toHaveBeenCalledWith(path, 'two');
  } finally { next.dispose(); }
});

it('rejects a stale disk snapshot captured before removal and delivered after it', async () => {
  const first = Promise.withResolvers();
  const replacement = Promise.withResolvers();
  const stale = { owner: 'one', entries: [{ path, value: 'refused' }] };
  const store = {
    load: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(replacement.promise),
    remove: vi.fn(() => true),
  };
  const register = () => registerResourcePersistence({ store, prefixes: ['/private/'] });
  const old = register();
  DaysideAPI.mockRejectedValueOnce({ status: 403 });
  await expect(readApiResource(path)).rejects.toMatchObject({ status: 403 });
  old.dispose();
  const next = register();
  try {
    first.resolve(stale);
    await old.ready;
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(path, 'one');
    replacement.resolve(stale);
    expect(await next.ready).toBe(0);
    next.setOwner('one');
    expect(peekApiResource(path)).toBeUndefined();
  } finally { next.dispose(); }
});

it('keeps a failed removal blocked until a confirmed replacement write', async () => {
  let disk = 'refused';
  const store = {
    load: async () => ({ owner: 'one', entries: [{ path, value: disk }] }),
    remove: vi.fn(async () => false),
    put: vi.fn(async (key, value) => { disk = value; return true; }),
  };
  const register = () => registerResourcePersistence({ store, prefixes: ['/private/'], owner: 'one' });
  const old = register();
  await old.ready;
  DaysideAPI.mockRejectedValueOnce({ status: 403 });
  await expect(readApiResource(path, { freshMs: 0 })).rejects.toMatchObject({ status: 403 });
  old.dispose();
  const next = register();
  try {
    await next.ready;
    expect(peekApiResource(path)).toBeUndefined();
    DaysideAPI.mockResolvedValueOnce('healthy');
    await readApiResource(path);
    flushApiResourcePersistence();
    await Promise.resolve();
  } finally { next.dispose(); }
  const reopened = register();
  try {
    await reopened.ready;
    expect(peekApiResource(path)).toBe('healthy');
  } finally { reopened.dispose(); }
});

it('reports unsuccessful removal when IndexedDB is unavailable', async () => {
  const { createIdbResourceStore } = await import('./persistentResourceStore.js');
  vi.stubGlobal('indexedDB', undefined);
  try {
    await expect(createIdbResourceStore('fixture').remove(path, 'one')).resolves.toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it('preserves each owner’s refusal on the same path when a storage claim fails', async () => {
  const store = {
    load: async () => ({ owner: 'one', entries: [{ path, value: 'private one' }, { path: other, value: 'allowed' }] }),
    claimOwner: vi.fn(async () => false),
    remove: vi.fn(async () => false),
  };
  const register = () => registerResourcePersistence({ store, prefixes: ['/private/'], owner: 'one' });
  const first = register();
  try {
    await first.ready;
    DaysideAPI.mockRejectedValue({ status: 403 });
    await expect(readApiResource(path, { freshMs: 0 })).rejects.toMatchObject({ status: 403 });
    first.setOwner('two');
    expect(store.claimOwner).toHaveBeenCalledWith('two');
    await expect(readApiResource(path)).rejects.toMatchObject({ status: 403 });
    expect(store.remove.mock.calls).toEqual([[path, 'one'], [path, 'two']]);
  } finally { first.dispose(); }

  store.remove.mockResolvedValueOnce(true);
  const recovered = register();
  try {
    await recovered.ready;
    expect(peekApiResource(path)).toBeUndefined();
    expect(peekApiResource(other)).toBe('allowed');
    expect(store.remove).toHaveBeenLastCalledWith(path, 'one');
  } finally { recovered.dispose(); }
});

it('a late replacement write cannot clear another owner’s refusal or a newer denial', async () => {
  const write = Promise.withResolvers();
  let diskOwner = 'one';
  const store = {
    load: async () => ({ owner: diskOwner, entries: [{ path, value: 'private' }] }),
    claimOwner: vi.fn(async () => false),
    remove: vi.fn(async () => false),
    put: vi.fn(() => write.promise),
  };
  const register = () => registerResourcePersistence({ store, prefixes: ['/private/'], owner: diskOwner });
  const first = register();
  try {
    await first.ready;
    DaysideAPI.mockRejectedValue({ status: 403 });
    const deny = () => expect(readApiResource(path, { freshMs: 0 })).rejects.toMatchObject({ status: 403 });
    await deny();
    primeApiResource(path, 'replacement');
    flushApiResourcePersistence();
    expect(store.put).toHaveBeenCalledOnce();
    await deny();
    first.setOwner('two');
    await deny();
    write.resolve(true);
    await write.promise;
  } finally { first.dispose(); }
  for (diskOwner of ['one', 'two']) {
    const recovered = register();
    try {
      await recovered.ready;
      expect(peekApiResource(path)).toBeUndefined();
      expect(store.remove).toHaveBeenLastCalledWith(path, diskOwner);
    } finally { recovered.dispose(); }
  }
});

it('supersedes overlapping unclaimed and known denials after a matching owner write', async () => {
  let disk = 'private';
  const delayed = Promise.withResolvers();
  const snapshot = () => ({ owner: 'one', entries: [{ path, value: disk }] });
  const store = {
    load: vi.fn(async () => snapshot()).mockResolvedValueOnce(snapshot()).mockReturnValueOnce(delayed.promise),
    remove: vi.fn(async () => false),
    put: vi.fn(async (key, value) => { disk = value; return true; }),
  };
  const register = () => registerResourcePersistence({ store, prefixes: ['/private/'] });
  const deny = () => expect(readApiResource(path, { freshMs: 0 })).rejects.toMatchObject({ status: 403 });
  DaysideAPI.mockRejectedValue({ status: 403 });
  const first = register();
  try {
    await first.ready;
    first.setOwner('one');
    await deny();
  } finally { first.dispose(); }
  const pending = register();
  try {
    await deny();
    delayed.resolve(snapshot());
    await pending.ready;
    pending.setOwner('one');
    expect(peekApiResource(path)).toBeUndefined();
    primeApiResource(path, 'fresh');
    flushApiResourcePersistence();
    await Promise.resolve();
  } finally { pending.dispose(); }
  const recovered = register();
  try {
    await recovered.ready;
    recovered.setOwner('one');
    expect(peekApiResource(path)).toBe('fresh');
  } finally { recovered.dispose(); }
});

it('revokes peers on an independent refusal and retires the older cache read for only that path', async () => {
  const { reportApiResourceRefusal, onApiResourceRefused } = await import('./useApiResource.js');
  const late = Promise.withResolvers();
  const clear = vi.fn();
  const unsubscribe = onApiResourceRefused(clear);
  DaysideAPI.mockReturnValueOnce(late.promise);
  const peer = renderHook(() => useApiResource(path, { swr: true }));
  try {
    act(() => { reportApiResourceRefusal(path, { status: 503 }); });
    expect(peer.result.current.data).toBe('known');
    expect(clear).not.toHaveBeenCalled();
    act(() => { reportApiResourceRefusal(path, { status: 403 }); });
    expect(clear).toHaveBeenCalledWith(path, { status: 403 });
    await act(async () => late.resolve('late'));
    expect(peer.result.current).toMatchObject({ data: null, error: { status: 403 }, revalidating: false });
    expect(peekApiResource(path)).toBeUndefined();
    expect(peekApiResource(other)).toBe('other');
  } finally { unsubscribe(); }
});

it('supersedes independent reads only on the same path and keeps the latest owner through settlement', async () => {
  const { beginIndependentApiRead } = await import('./useApiResource.js');
  resetApiResourceCache();
  const first = beginIndependentApiRead(path);
  const peer = beginIndependentApiRead(other);
  const next = beginIndependentApiRead(path);
  expect(first.current()).toBe(false);
  first.release();
  expect(prefetchApiResources([path, other])).toBe(0);
  expect(next.current()).toBe(true);
  DaysideAPI.mockResolvedValueOnce('new');
  const reader = renderHook(() => useApiResource(path, { swr: true }));
  expect(next.current()).toBe(false);
  await act(async () => {});
  expect(reader.result.current.data).toBe('new');
  expect(next.current()).toBe(false);
  expect(peer.current()).toBe(true);
  resetApiResourceCache(other);
  expect(peer.current()).toBe(false);
});

it('settles a displaced cold reader only from the current independent failure', async () => {
  const { beginIndependentApiRead } = await import('./useApiResource.js');
  resetApiResourceCache(path);
  const held = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(held.promise).mockResolvedValueOnce('fresh');
  const peer = renderHook(() => useApiResource(path, { swr: true }));
  let first, current;
  act(() => { first = beginIndependentApiRead(path); current = beginIndependentApiRead(path); });
  expect(peer.result.current.loading).toBe(true);
  act(() => { first.fail({ status: 403 }); first.release(); });
  expect(peer.result.current.loading).toBe(true);
  act(() => { current.fail({ status: 503 }); current.release(); });
  expect(peer.result.current).toMatchObject({ data: null, loading: false, error: { status: 503 } });
  await act(async () => held.resolve('stale'));
  expect(peer.result.current).toMatchObject({ data: null, error: { status: 503 } });
  await act(async () => peer.result.current.reload());
  expect(peer.result.current.data).toBe('fresh');
});

it('resumes after displacing a cold read without publishing a snapshot', async () => {
  const { beginIndependentApiRead } = await import('./useApiResource.js');
  resetApiResourceCache(path);
  const held = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(held.promise).mockResolvedValueOnce('resumed');
  const peer = renderHook(() => useApiResource(path, { swr: true }));
  await act(async () => { beginIndependentApiRead(path).release(); });
  expect(peer.result.current.data).toBe('resumed');
  await act(async () => held.resolve('stale'));
  expect(peer.result.current.data).toBe('resumed');
});
