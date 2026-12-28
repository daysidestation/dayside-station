import { expect, it, vi } from 'vitest';
import { createScope } from './scope.mjs';

it('ignores obsolete guards and disposes once', async () => {
  const exit = vi.fn(), stop = vi.fn(), old = createScope(exit);
  const pending = Promise.withResolvers();
  old.own(stop);
  old.guard(() => pending.promise);
  const first = old.close(), second = old.close();
  old.revoke();
  const next = createScope(exit);
  pending.resolve({ allow: true });
  expect(await Promise.all([first, second])).toEqual(['stale', 'stale']);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(exit).not.toHaveBeenCalled();
  expect(next.signal.aborted).toBe(false);
});

it('coalesces requests and exits once with the first result after cleanup', async () => {
  const events = [];
  const scope = createScope(result => events.push(result));
  const save = Promise.withResolvers();
  const guard = vi.fn(() => save.promise);
  scope.guard(guard);
  scope.own(() => events.push('stop'));
  const first = scope.close('done');
  const second = scope.close('other');
  expect(guard).toHaveBeenCalledTimes(1);
  expect(scope.signal.aborted).toBe(false);
  save.resolve({ allow: true, persisted: false });
  expect(await Promise.all([first, second])).toEqual(['closed', 'closed']);
  expect(await scope.close()).toBe('stale');
  expect(events).toEqual(['stop', 'done']);
});

it('allows retry after veto, rejection and synchronous failure', async () => {
  const exit = vi.fn();
  const scope = createScope(exit);
  scope.guard(vi.fn()
    .mockResolvedValueOnce({ allow: false })
    .mockRejectedValueOnce(new Error('save'))
    .mockImplementationOnce(() => { throw new Error('save'); })
    .mockResolvedValueOnce({ allow: true }));
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(await scope.close()).toBe('blocked');
    expect(scope.signal.aborted).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  }
  expect(await scope.close()).toBe('closed');
  expect(exit).toHaveBeenCalledTimes(1);
});

it('ignores superseded guards and obsolete unregister callbacks', async () => {
  const exit = vi.fn();
  const scope = createScope(exit);
  const old = Promise.withResolvers(), current = Promise.withResolvers();
  const unregister = scope.guard(() => old.promise);
  const first = scope.close();
  scope.guard(() => current.promise);
  unregister();
  const second = scope.close();
  old.resolve({ allow: true });
  expect(await first).toBe('stale');
  expect(exit).not.toHaveBeenCalled();
  current.resolve({ allow: false });
  expect(await second).toBe('blocked');
});

it('ignores a rejected unregistered guard and permits unguarded close', async () => {
  const exit = vi.fn();
  const scope = createScope(exit);
  const save = Promise.withResolvers();
  const unregister = scope.guard(() => save.promise);
  const first = scope.close();
  unregister();
  save.reject(new Error('late'));
  expect(await first).toBe('stale');
  expect(exit).not.toHaveBeenCalled();
  expect(await scope.close()).toBe('closed');
});

it('aborts before reverse cleanup, tolerates failures and disposes late resources', () => {
  const events = [];
  const scope = createScope(vi.fn());
  scope.signal.addEventListener('abort', () => events.push('abort'));
  scope.own(() => events.push('first'));
  const dispose = scope.own(() => events.push('early'));
  dispose();
  dispose();
  const failure = new Error('cleanup');
  const diagnostic = vi.fn();
  scope.signal.addEventListener('disposeerror', event => diagnostic(event.detail));
  scope.own(() => { throw failure; });
  scope.own(() => events.push('last'));
  scope.revoke();
  scope.revoke();
  const late = scope.own(() => events.push('late'));
  late();
  expect(diagnostic).toHaveBeenCalledExactlyOnceWith(failure);
  expect(events).toEqual(['early', 'abort', 'last', 'first', 'late']);
});
