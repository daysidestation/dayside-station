import { expect, it, vi } from 'vitest';
import { createSlot } from './transition.mjs';

const request = { id: 'game', mode: 'fitness', params: {} };
const remote = { ...request, mode: 'remote' };

function setup() {
  const host = {
    check: vi.fn(async () => 'ready'),
    mount: vi.fn(() => vi.fn()),
    onExit: vi.fn(),
  };
  return { host, slot: createSlot(host) };
}

it('keeps the current instance until a save permits replacement', async () => {
  const { host, slot } = setup();
  await slot.replace(request);
  const original = slot.current();
  const save = Promise.withResolvers();
  const started = Promise.withResolvers();
  original.guard(() => {
    started.resolve();
    return save.promise;
  });
  const change = slot.replace(remote);
  await started.promise;
  expect(await slot.replace(request)).toBe('busy');
  expect(slot.current()).toBe(original);
  save.resolve({ allow: false });
  expect(await change).toBe('blocked');
  expect(host.mount).toHaveBeenCalledTimes(1);
  expect(original.signal.aborted).toBe(false);

  original.guard(async () => ({ allow: true }));
  expect(await slot.replace(remote)).toBe('ready');
  expect(original.signal.aborted).toBe(true);
  expect(host.mount.mock.results[0].value).toHaveBeenCalledOnce();
  expect(host.mount).toHaveBeenLastCalledWith(remote, slot.current());
  expect(host.onExit).not.toHaveBeenCalled();
  await slot.current().close('done');
  expect(slot.current()).toBeNull();
  expect(host.onExit).toHaveBeenCalledExactlyOnceWith('done');
});

it('leaves the child and guard untouched on failed preflight', async () => {
  const { host, slot } = setup();
  await slot.replace(request);
  const original = slot.current();
  const guard = vi.fn();
  original.guard(guard);
  host.check.mockResolvedValueOnce('denied').mockRejectedValueOnce(new Error('offline'));
  expect(await slot.replace(remote)).toBe('denied');
  expect(await slot.replace(remote)).toBe('unavailable');
  expect(slot.current()).toBe(original);
  expect(guard).not.toHaveBeenCalled();
  expect(host.onExit).not.toHaveBeenCalled();
});

it.each(['denied', 'pending', 'error'])('returns safely on failed recheck (%s)', async decision => {
  const { host, slot } = setup();
  await slot.replace(request);
  const original = slot.current();
  host.check.mockResolvedValueOnce('ready');
  if (decision === 'error') host.check.mockRejectedValueOnce(new Error('offline'));
  else host.check.mockResolvedValueOnce(decision);
  expect(await slot.replace(remote)).toBe(decision === 'error' ? 'unavailable' : decision);
  expect(original.signal.aborted).toBe(true);
  expect(host.mount).toHaveBeenCalledTimes(1);
  expect(slot.current()).toBeNull();
  expect(host.onExit).toHaveBeenCalledOnce();
});

it('revokes partial setup and permits retry after mount throws', async () => {
  const { host, slot } = setup();
  await slot.replace(request);
  const stop = vi.fn();
  host.mount.mockImplementationOnce((_, scope) => {
    scope.own(stop);
    throw new Error('failed');
  });
  expect(await slot.replace(remote)).toBe('unavailable');
  expect(stop).toHaveBeenCalledOnce();
  expect(slot.current()).toBeNull();
  expect(host.onExit).toHaveBeenCalledOnce();
  expect(await slot.replace(request)).toBe('ready');
});

it.each(['preflight', 'recheck'])('invalidates pending %s on revoke', async phase => {
  const { host, slot } = setup();
  await slot.replace(request);
  const checking = Promise.withResolvers();
  const decision = Promise.withResolvers();
  if (phase === 'recheck') host.check.mockResolvedValueOnce('ready');
  host.check.mockImplementationOnce(() => {
    checking.resolve();
    return decision.promise;
  });
  const change = slot.replace(remote);
  await checking.promise;
  expect(await slot.replace(request)).toBe('busy');
  slot.revoke();
  expect(slot.current()).toBeNull();
  expect(await slot.replace(request)).toBe('ready');
  const next = slot.current();
  decision.resolve('ready');
  expect(await change).toBe('stale');
  expect(slot.current()).toBe(next);
  expect(host.mount).toHaveBeenCalledTimes(2);
  expect(host.onExit).not.toHaveBeenCalled();
});

it('cancels replacement when the guard changes during a save', async () => {
  const { host, slot } = setup();
  await slot.replace(request);
  const original = slot.current();
  const save = Promise.withResolvers();
  const started = Promise.withResolvers();
  original.guard(() => {
    started.resolve();
    return save.promise;
  });
  const change = slot.replace(remote);
  await started.promise;
  original.guard(async () => ({ allow: false }));
  save.resolve({ allow: true, persisted: true });
  expect(await change).toBe('stale');
  expect(slot.current()).toBe(original);
  expect(host.onExit).not.toHaveBeenCalled();
});

it('honors independent child exit during preflight', async () => {
  const { host, slot } = setup();
  await slot.replace(request);
  const decision = Promise.withResolvers();
  host.check.mockReturnValueOnce(decision.promise);
  const change = slot.replace(remote);
  await slot.current().close('done');
  decision.resolve('ready');
  expect(await change).toBe('stale');
  expect(host.onExit).toHaveBeenCalledExactlyOnceWith('done');
  expect(slot.current()).toBeNull();
});

it('holds the lock through mount and disposes late setup on revoke', async () => {
  const { host, slot } = setup();
  const stop = vi.fn();
  let nested;
  host.mount.mockImplementationOnce(() => {
    nested = slot.replace(remote);
    slot.revoke();
    return stop;
  });
  expect(await slot.replace(request)).toBe('stale');
  expect(await nested).toBe('busy');
  expect(stop).toHaveBeenCalledOnce();
  expect(slot.current()).toBeNull();
  expect(host.onExit).not.toHaveBeenCalled();
});

it('preserves a child result when replacement joins its pending close', async () => {
  const { host, slot } = setup();
  await slot.replace(request);
  const save = Promise.withResolvers();
  const child = slot.current();
  child.guard(() => save.promise);
  const close = child.close('done');
  const joined = Promise.withResolvers();
  const originalClose = child.close;
  vi.spyOn(child, 'close').mockImplementation(result => {
    joined.resolve();
    return originalClose(result);
  });
  const change = slot.replace(remote);
  await joined.promise;
  save.resolve({ allow: true });
  expect(await close).toBe('closed');
  expect(host.onExit).toHaveBeenCalledExactlyOnceWith('done');
  expect(await change).toBe('stale');
  expect(host.mount).toHaveBeenCalledTimes(1);
  expect(slot.current()).toBeNull();
});
