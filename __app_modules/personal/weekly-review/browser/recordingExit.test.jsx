import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { Presentation } from '../../../../__capabilities/screen-host/browser/runtime.mjs';
import { createScope } from '../../../../__capabilities/screen-host/portable/runtime/scope.mjs';
import { recordingGuard, useRecordingExit } from './recordingExit.js';

afterEach(() => { cleanup(); vi.useRealTimers(); });

function renderRecording(mode, finalize) {
  const returnToCaller = vi.fn();
  const scope = createScope(returnToCaller);
  const recording = { stop: vi.fn(), flush: vi.fn(), finalize: vi.fn(finalize), removeDraft: vi.fn() };
  const hook = renderHook(() => useRecordingExit({...recording}), {
    wrapper: ({children}) => <Presentation mode={mode} dismissible scope={scope}
      needs={{requires:[], optional:[]}} bindings={{}}>{children}</Presentation>,
  });
  return {...recording, scope, returnToCaller, exit:hook.result.current, rerender:hook.rerender};
}

it.each(['agenda','layout','standalone'])('keeps a timed-out draft in %s', async mode => {
  vi.useFakeTimers();
  const final = Promise.withResolvers();
  const view = renderRecording(mode, () => final.promise);
  const closing = view.exit();
  await vi.advanceTimersByTimeAsync(8000);
  await closing;
  final.resolve({ok:true});
  await Promise.resolve();
  expect(view.removeDraft).not.toHaveBeenCalled();
  expect(view.returnToCaller).toHaveBeenCalledTimes(1);
});

it.each(['agenda','layout','standalone'])('shares Back and Save across rerenders in %s', async mode => {
  const final = Promise.withResolvers();
  const view = renderRecording(mode, () => final.promise);
  const back = mode === 'layout' ? view.exit() : view.scope.close();
  view.rerender();
  const save = view.exit();
  expect(view.returnToCaller).not.toHaveBeenCalled();
  final.resolve({ok:true});
  await Promise.all([back, save]);
  for (const fn of [view.stop, view.flush, view.finalize, view.removeDraft, view.returnToCaller]) {
    expect(fn).toHaveBeenCalledTimes(1);
  }
});

it.each(['agenda','layout'])('ignores a late confirmation after forced removal in %s', async mode => {
  const final = Promise.withResolvers();
  const started = Promise.withResolvers();
  const view = renderRecording(mode, () => { started.resolve(); return final.promise; });
  const closing = view.exit();
  await started.promise;
  view.scope.revoke();
  final.resolve({ok:true});
  await closing;
  expect(view.removeDraft).not.toHaveBeenCalled();
  expect(view.returnToCaller).not.toHaveBeenCalled();
});

it.each([async () => { throw Error('offline'); }, async () => ({ok:false}), async () => null])(
  'permits exit without claiming persistence on failed confirmation %#', async finalize => {
    const removeDraft = vi.fn();
    const guard = recordingGuard({stop:vi.fn(), flush:vi.fn(), finalize, removeDraft});
    expect(await guard()).toEqual({allow:true, persisted:false});
    expect(removeDraft).not.toHaveBeenCalled();
  },
);

it('waits for the tail and its upload before finalizing', async () => {
  const calls = [];
  const guard = recordingGuard({
    stop: async () => { await Promise.resolve(); calls.push('tail'); },
    flush: async () => { await Promise.resolve(); calls.push('upload'); },
    finalize: async () => { calls.push('finalize'); return {ok:true}; },
    removeDraft: () => calls.push('remove'),
  });
  expect(await guard()).toEqual({allow:true, persisted:true});
  expect(calls).toEqual(['tail', 'upload', 'finalize', 'remove']);
});

it('does not start finalization when a timed-out flush eventually drains', async () => {
  vi.useFakeTimers();
  const upload = Promise.withResolvers();
  const finalize = vi.fn();
  const guard = recordingGuard({stop:vi.fn(), flush:() => upload.promise, finalize, removeDraft:vi.fn()});
  const closing = guard();
  await vi.advanceTimersByTimeAsync(8000);
  expect(await closing).toEqual({allow:true, persisted:false});
  upload.resolve();
  await Promise.resolve();
  expect(finalize).not.toHaveBeenCalled();
});

it('offers no exit for a placement without a dismissal callback', () => {
  const scope = createScope(vi.fn());
  const {result} = renderHook(() => useRecordingExit({}), {
    wrapper: ({children}) => <Presentation mode="layout" scope={scope}
      needs={{requires:[], optional:[]}} bindings={{}}>{children}</Presentation>,
  });
  expect(result.current).toBeUndefined();
});
