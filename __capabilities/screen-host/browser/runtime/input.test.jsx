import { expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { fireEvent, renderHook } from '@testing-library/react';
import { createStack } from '../../portable/runtime/stack.mjs';
import { getActionBus } from '../input/ActionBus.js';
import { useScopedRemoteControls } from '../input/useScopedRemoteControls.js';
import { bindInput } from './input.js';

function frame(stack, id = 'same') {
  const stop = vi.fn();
  const restore = vi.fn();
  const host = {
    check: vi.fn(async () => 'ready'),
    mount: vi.fn(() => stop),
    onExit: vi.fn(),
  };
  return {
    ...host, restore, stop,
    push: () => stack.push(host, { id, mode: 'agenda', params: {} }, restore),
  };
}

it('skips revoked callers and drops their results', async () => {
  const home = vi.fn();
  const stack = createStack(home);
  const parent = frame(stack, 'parent');
  const child = frame(stack, 'child');
  await parent.push();
  await child.push();
  parent.check.mockResolvedValue('denied');
  await stack.recheck();
  expect(parent.stop).toHaveBeenCalledOnce();
  await stack.active().close('done');
  await vi.waitFor(() => expect(home).toHaveBeenCalledOnce());
  expect(child.onExit).not.toHaveBeenCalled();
  expect(parent.restore).not.toHaveBeenCalled();
});

it('rechecks before returning a result and focus to the original instance', async () => {
  const stack = createStack(vi.fn());
  const parent = frame(stack);
  const child = frame(stack);
  await parent.push();
  const caller = stack.active();
  await child.push();
  parent.check.mockResolvedValueOnce('pending');
  await stack.active().close('ok');
  expect(stack.active()).toBeNull();
  expect(child.onExit).not.toHaveBeenCalled();
  expect(parent.restore).not.toHaveBeenCalled();
  await stack.recheck();
  await stack.recheck();
  expect(stack.active()).toBe(caller);
  expect(child.onExit).toHaveBeenCalledExactlyOnceWith('ok');
  expect(parent.restore).toHaveBeenCalledOnce();
});

it('checks descendants independently and restores the nearest eligible frame', async () => {
  const stack = createStack(vi.fn());
  const root = frame(stack);
  const parent = frame(stack);
  const child = frame(stack);
  await root.push();
  await parent.push();
  await child.push();
  parent.check.mockResolvedValue('denied');
  child.check.mockResolvedValue('unavailable');
  await stack.recheck();
  expect(child.stop).toHaveBeenCalledOnce();
  expect(parent.stop).toHaveBeenCalledOnce();
  expect(root.restore).toHaveBeenCalledOnce();
  expect(child.onExit).not.toHaveBeenCalled();
});

it('never delivers to a different caller with the same ID on return', async () => {
  const stack = createStack(vi.fn());
  const root = frame(stack);
  const parent = frame(stack);
  const child = frame(stack);
  await root.push();
  await parent.push();
  await child.push();
  parent.check.mockResolvedValue('denied');
  await stack.active().close('done');
  await vi.waitFor(() => expect(root.restore).toHaveBeenCalledOnce());
  expect(child.onExit).not.toHaveBeenCalled();
});

it('aborts an in-flight push when disposed', async () => {
  const stack = createStack(vi.fn());
  const parent = frame(stack);
  const child = frame(stack);
  await parent.push();
  let resolve;
  child.check.mockReturnValue(new Promise(done => { resolve = done; }));
  const pending = child.push();
  expect(stack.active()).toBeNull();
  stack.dispose();
  resolve('ready');
  expect(await pending).toBe('unavailable');
  expect(child.mount).not.toHaveBeenCalled();
  expect(parent.stop).toHaveBeenCalledOnce();
});

it('routes each key once, suspends during checks and removes listeners on exit', async () => {
  const bus = getActionBus();
  const { unmount } = renderHook(() => useScopedRemoteControls(useRef(document.body)));
  const subscribe = fn => bus.subscribe('controls:action', fn);
  const count = () => bus.subscribers.get('controls:action').size;
  const initial = count();
  const stack = createStack(vi.fn());
  const parent = frame(stack);
  const child = frame(stack);
  const first = vi.fn();
  const second = vi.fn();
  const key = () => fireEvent.keyDown(window, { key: 'Enter' });
  await parent.push();
  bindInput(stack.active(), stack.active, subscribe, first);
  await child.push();
  bindInput(stack.active(), stack.active, subscribe, second);
  const checking = stack.recheck();
  key();
  expect(second).not.toHaveBeenCalled();
  await checking;
  key();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'select' }));
  await stack.active().close();
  await vi.waitFor(() => expect(parent.restore).toHaveBeenCalledOnce());
  expect(count()).toBe(initial + 1);
  key();
  expect(first).toHaveBeenCalledOnce();
  stack.dispose();
  expect(count()).toBe(initial);
  unmount();
});

it('ignores stale checks after revocation and never restores a revoked scope', async () => {
  const home = vi.fn();
  const stack = createStack(home);
  const parent = frame(stack);
  await parent.push();
  let resolve;
  parent.check.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const earlier = stack.recheck();
  parent.check.mockResolvedValue('denied');
  await stack.recheck();
  resolve('ready');
  await earlier;
  expect(stack.active()).toBeNull();
  expect(parent.stop).toHaveBeenCalledOnce();
  expect(home).toHaveBeenCalledOnce();
});

it('cleans up partial setup and checks the caller again after a failed mount', async () => {
  const stack = createStack(vi.fn());
  const parent = frame(stack);
  const child = frame(stack);
  await parent.push();
  const caller = stack.active();
  child.mount.mockImplementation((request, scope) => {
    scope.own(child.stop);
    throw new Error('missing dependency');
  });
  expect(await child.push()).toBe('unavailable');
  expect(child.stop).toHaveBeenCalledOnce();
  expect(parent.check).toHaveBeenCalledTimes(2);
  expect(stack.active()).toBe(caller);
  expect(parent.restore).toHaveBeenCalledOnce();
  expect(child.onExit).not.toHaveBeenCalled();
});

it('retains the result when restoring focus starts another authorization check', async () => {
  const stack = createStack(vi.fn());
  const parent = frame(stack);
  const child = frame(stack);
  await parent.push();
  await child.push();
  let rechecking;
  parent.restore.mockImplementation(() => { rechecking = stack.recheck(); });
  await stack.active().close('done');
  await vi.waitFor(() => expect(parent.restore).toHaveBeenCalledOnce());
  await rechecking;
  expect(child.onExit).toHaveBeenCalledExactlyOnceWith('done');
  await stack.recheck();
  expect(child.onExit).toHaveBeenCalledOnce();
});
