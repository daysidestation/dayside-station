import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useCommonMediaController } from './useCommonMediaController.js';
import { useMediaResilience } from './useMediaResilience.js';
import { makeFakeEl } from './__testHelpers/fakeMediaEl.js';
import { createRecoveryIdentity, recoverySessionKey } from '../lib/recovery/recoveryIdentity.js';
import { createRecoveryLedger, _setSharedLedgerForTests } from '../lib/recoveryLedger.js';
import * as Logger from '../../../../../frontend/src/lib/logging/Logger.js';

const unexpected = vi.hoisted(() => {
  const fail = vi.fn(() => { throw Error('unexpected I/O'); });
  for (const key of ['Audio', 'AudioContext', 'fetch', 'XMLHttpRequest']) vi.stubGlobal(key, fail);
  HTMLMediaElement.prototype.play = fail;
  return fail;
});
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({})) }));

const ranges = pairs => ({
  length: pairs.length, start: i => pairs[i][0], end: i => pairs[i][1]
});
let ledger;
const log = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  log.mockClear();
  const logger = { info: log, warn: log, debug: log, error: log, sampled: log, child: () => logger };
  vi.spyOn(Logger, 'getLogger').mockReturnValue(logger);
  ledger = createRecoveryLedger({ now: Date.now });
  vi.spyOn(ledger, 'request');
  _setSharedLedgerForTests(ledger);
});
afterEach(() => {
  cleanup();
  _setSharedLedgerForTests(null);
  const pending = vi.getTimerCount();
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(unexpected).not.toHaveBeenCalled();
  expect(pending).toBe(0);
});

function replay(t, audio = false, startup = false, ladder = false) {
  const identity = createRecoveryIdentity({ ownerId: 'replay' });
  const key = recoverySessionKey(identity.getTarget());
  const el = makeFakeEl({
    currentTime: t, duration: 20000, buffered: ranges([[0, 20000]]),
    readyState: 4, networkState: 2, currentSrc: 'https://example.test/video',
    pause: vi.fn(() => { el.paused = true; }),
    play: vi.fn(async () => { el.paused = false; }), load: vi.fn(),
    getAttribute: () => null, setAttribute: vi.fn(), removeAttribute: vi.fn()
  });
  const meta = { assetId: 'replay', mediaKey: 'replay', src: el.currentSrc };
  const onReload = vi.fn();
  const onProgress = vi.fn();
  const onPlaybackMetrics = vi.fn();
  const getMediaEl = () => el;
  const hook = renderHook(({ held = false, session = key, owner = identity }) => {
    const api = useCommonMediaController({ meta, isAudio: audio, isVideo: !audio,
      onPlaybackMetrics, onProgress, recoverySessionKey: session, recoveryIdentity: owner, recoveryHeld: held });
    api.containerRef.current = el;
    useMediaResilience({
      meta, waitKey: 'replay', getMediaEl, playbackSessionKey: session, onReload,
      disabled: !ladder, seconds: api.seconds, externalStalled: api.isStalled,
      isPaused: api.isPaused, isSeeking: api.isSeeking, requestHeld: held,
    });
    return api;
  }, { initialProps: {} });
  const progress = pos => act(() => { el.currentTime = pos; el._fire('timeupdate'); });
  if (startup) act(() => el._fire('waiting'));
  else {
    progress(t);
    act(() => el._fire('playing'));
  }
  return { identity, key, el, hook, progress, onReload, onProgress, onPlaybackMetrics, snapshot: () => ledger.snapshot(key) };
}

function advance(ms, tick) {
  for (let i = 0; i < ms; i += 500) {
    act(() => { tick?.(); vi.advanceTimersByTime(Math.min(500, ms - i)); });
  }
}

it('range edge', async () => {
  const { nudgeTarget } = await import('./nudgeTarget.js');
  expect(nudgeTarget(10, ranges([[10, 11]]))).toBeNull();
  expect(nudgeTarget(10, ranges([]))).toBeNull();
  expect(nudgeTarget(10, ranges([[8, 9], [11, 12]]))).toBeNull();
  expect(nudgeTarget(NaN, ranges([[9, 11]]))).toBeNull();
  expect(nudgeTarget(10, ranges([[9, 11]]))).toBe(9.999);
});

it.each([
  [8810, 16661.12, 'freeze'],
  [26014, 17143.72, 'hole'],
  [23756, 17196.88, 'reject'],
  [59691, 17310.80, 'starved'],
])('four waits %i ms at %f (%s)', async (ms, t, condition) => {
  const { el, hook, onReload, progress, snapshot } = replay(t, false, false, true);
  const starved = condition === 'starved';
  if (condition === 'hole') el.buffered = ranges([[0, t - 1], [t + 1, t + 10]]);
  if (condition === 'reject') el.play.mockRejectedValueOnce(Error('blocked'));
  if (starved) {
    el.readyState = 2;
    el.buffered = ranges([[0, t + 0.05]]);
  }
  const tick = starved ? () => el._fire('progress') : null;
  advance(2000, tick);
  expect(hook.result.current.isStalled).toBe(true);
  advance(6810, tick);
  await act(async () => {});
  const attempts = ['freeze', 'reject'].includes(condition) ? 1 : 0;
  expect(snapshot()?.count ?? 0).toBe(attempts);
  if (attempts) {
    expect(log).toHaveBeenCalledWith('playback.recovery-strategy', expect.objectContaining({
      attempt: 1, actionId: expect.any(String), outcome: 'attempted',
      bufferAheadSec: expect.any(Number), readyState: 4, networkState: 2
    }));
  }
  if (condition === 'freeze') {
    act(() => el._fire('seeked'));
    expect(snapshot().inFlightActionId).toBeTruthy();
    progress(t + 1);
    expect(log).toHaveBeenCalledWith('playback.recovery-resolved', expect.objectContaining({ outcome: 'progress' }));
    advance(20); // flush seek animation frames
  }
  expect(snapshot()?.inFlightActionId ?? null).toBeNull();
  if (condition === 'reject') {
    expect(hook.result.current.isStalled).toBe(true);
    expect(log).toHaveBeenCalledWith('playback.nudge-outcome', expect.objectContaining({ outcome: 'play-rejected' }));
  }
  advance(ms - 8810, tick);
  expect(ledger.request.mock.calls.filter(([r]) => r.actor === 'controller-nudge')).toHaveLength(attempts);
  expect(el.play).toHaveBeenCalledTimes(attempts);
  if (starved || condition === 'freeze') expect(onReload).not.toHaveBeenCalled();
  else expect(onReload).toHaveBeenCalled();
});

it.each([3411, 3309, 5483, 4036])('short waits %i', ms => {
  const audio = ms > 4000;
  const { el, progress, snapshot } = replay(ms === 5483 ? 0 : 10, audio, ms === 5483);
  el.seeking = !audio;
  el.paused = ms === 4036;
  advance(ms);
  el.seeking = false;
  progress(11);
  advance(6000); // original deadline has elapsed, next episode is still below it
  expect(snapshot()).toBeNull();
  expect(el.play).not.toHaveBeenCalled();
});

it.each(['manual', 'governance', 'memo', 'near-end', 'renderer'])('intent %s', kind => {
  const { identity, el, hook, snapshot } = replay(kind === 'near-end' ? 19999.8 : 10, kind === 'near-end');
  advance(2000);
  // At this layer manual pause and memo capture both arrive as a native
  // pause. The fitness player retains the ownership needed on review close.
  // Governance can hold recovery before a native pause event arrives.
  if (kind === 'manual' || kind === 'memo') el.paused = true;
  if (kind === 'governance') hook.rerender({ held: true });
  if (kind === 'renderer') identity.invalidateRenderer();
  advance(9000);
  expect(snapshot()).toBeNull();
  expect(el.play).not.toHaveBeenCalled();
});

it('intent prevents a late rejection from releasing the next renderer', async () => {
  const { identity, el, key, snapshot } = replay(10);
  let reject;
  el.play.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  advance(13000);
  identity.invalidateRenderer();
  const next = ledger.request({ sessionKey: key, actor: 'jolt' });
  expect(next.allowed).toBe(true);
  await act(async () => reject(Error('late')));
  expect(snapshot().inFlightActionId).toBe(next.actionId);
});

it('releases synchronous play failures and retains the stall', () => {
  const { el, snapshot, hook } = replay(10);
  el.play.mockImplementationOnce(() => { throw Error('blocked'); });
  advance(8810);
  expect(snapshot().inFlightActionId).toBeNull();
  expect(hook.result.current.isStalled).toBe(true);
});

it('rechecks a range evicted between reservation and actuation', () => {
  const { el, snapshot, hook } = replay(10);
  ledger.request.mockImplementationOnce(request => {
    el.buffered = ranges([]);
    return ledger.reserveAction(request);
  });
  advance(8810);
  expect(snapshot().inFlightActionId).toBeNull();
  expect(el.pause).not.toHaveBeenCalled();
  expect(el.play).not.toHaveBeenCalled();
  expect(hook.result.current.isStalled).toBe(true);
});

it('a new pause intent after rejection stops the ladder', async () => {
  const { el, identity, hook, onReload, onProgress, onPlaybackMetrics } = replay(10, false, false, true);
  el.play.mockRejectedValueOnce(Error('blocked'));
  advance(8810);
  await act(async () => {});
  expect(el.paused).toBe(true);
  expect(hook.result.current.isPaused).toBe(false);
  expect(onPlaybackMetrics).toHaveBeenCalledWith({ isPaused: false, stalled: true });
  act(() => { el._fire('pause'); el._fire('seeked'); });
  expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ paused: true, recoveryPaused: false }));
  act(() => identity.acceptUserIntent('pause'));
  expect(onPlaybackMetrics).toHaveBeenLastCalledWith({ isPaused: true });
  expect(hook.result.current.isPaused).toBe(true);
  advance(20000);
  expect(onReload).not.toHaveBeenCalled();
});

it.each(['session', 'identity'])('honors a pause on the same element after replacing the %s', async kind => {
  const { el, hook, onReload, onProgress } = replay(10, false, false, true);
  el.play.mockRejectedValueOnce(Error('blocked'));
  advance(8810);
  await act(async () => {});
  expect(el.paused).toBe(true);
  expect(hook.result.current.isPaused).toBe(false);

  hook.rerender(kind === 'session' ? { session: 'replacement' } : {
    owner: createRecoveryIdentity({ ownerId: 'replacement' })
  });
  expect(hook.result.current.getMediaEl()).toBe(el);
  expect(hook.result.current.isPaused).toBe(true);
  act(() => { el._fire('pause'); el._fire('timeupdate'); });
  expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ paused: true, recoveryPaused: true }));
  advance(20000);
  expect(onReload).not.toHaveBeenCalled();
});
