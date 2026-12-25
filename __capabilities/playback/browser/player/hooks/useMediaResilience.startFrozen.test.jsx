import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// 2026-12 (living-room TV, office, garage): a plain Plex video "started"
// (the element reported `playing`) and then sat at 0:00 for a minute or more.
// The startup deadline only guards a start that has produced NO progress at
// all, and the stall ladder only guards a player that is flagged waiting or
// stalled, so a start that reported `playing` and never moved was watched by
// nothing, and its black frame carried no overlay. One bounded retry, shown as
// "Starting…" while it waits.

vi.mock('../lib/playbackLogger.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, playbackLog: vi.fn() };
});

import { useMediaResilience } from './useMediaResilience.js';
import { playbackLog } from '../lib/playbackLogger.js';
import { createRecoveryLedger, _setSharedLedgerForTests } from '../lib/recoveryLedger.js';
import { makeFakeEl } from './__testHelpers/fakeMediaEl.js';
import { START_FROZEN_RETRY_MS } from '../lib/startFrozen.js';

let fakeNow;
let ledger;
const advance = (ms, onTick) => {
  for (let left = ms; left > 0; left -= 500) {
    const step = Math.min(500, left);
    fakeNow += step;
    onTick?.(step);
    act(() => { vi.advanceTimersByTime(step); });
  }
};
const retryLogs = () => playbackLog.mock.calls.filter(([event]) => event === 'start-retry').map(([, data]) => data);

const frozenEl = (over = {}) => makeFakeEl({
  currentTime: 0, duration: 1800, paused: false, seeking: false, readyState: 4, networkState: 1,
  currentSrc: 'https://example.test/file.mp4', ...over,
});
const baseArgs = (el, extra = {}) => ({
  onReload: vi.fn(), onExhausted: vi.fn(),
  meta: { src: 'https://example.test/stream/1', mediaKey: 'plex:1', contentId: 'plex:1', format: 'video', mediaType: 'video' },
  waitKey: 'plex:1:0', playbackSessionKey: 'session-start-frozen', disabled: false,
  getMediaEl: () => el, seconds: 0, externalStalled: false, ...extra,
});
// The element says `playing`, so the player counts the start as progress, and then never moves.
const startFrozen = (el, extra = {}) => {
  const args = baseArgs(el, extra);
  const hook = renderHook((props) => useMediaResilience(props), { initialProps: args });
  act(() => { el._fire('playing'); });
  return { args, hook };
};

beforeEach(() => {
  vi.useFakeTimers();
  fakeNow = 1_000_000;
  vi.setSystemTime(fakeNow);
  playbackLog.mockClear();
  ledger = createRecoveryLedger({ now: () => fakeNow, cooldownMs: 0 });
  _setSharedLedgerForTests(ledger);
});
afterEach(() => { vi.useRealTimers(); _setSharedLedgerForTests(null); });

describe('a start that reports playing and never leaves 0:00', () => {
  it('retries the stream once with a fresh URL after START_FROZEN_RETRY_MS, through the ledger', () => {
    const { args } = startFrozen(frozenEl());
    advance(START_FROZEN_RETRY_MS - 1500);
    expect(args.onReload).not.toHaveBeenCalled();
    advance(3000);
    expect(args.onReload).toHaveBeenCalledTimes(1);
    expect(args.onReload.mock.calls[0][0]).toMatchObject({ reason: 'start-frozen', refreshUrl: true });
    expect(ledger.snapshot(args.playbackSessionKey).count).toBe(1);
    const [retry] = retryLogs();
    expect(retry).toMatchObject({ mediaKey: 'plex:1', outcome: 'retried' });
    expect(retry.waitedMs).toBeGreaterThanOrEqual(START_FROZEN_RETRY_MS - 1000);
  });

  it('retries only once; a still-frozen start is logged and left to the existing stall flow', () => {
    const { args } = startFrozen(frozenEl());
    advance(START_FROZEN_RETRY_MS + 3000);
    expect(args.onReload).toHaveBeenCalledTimes(1);
    advance(START_FROZEN_RETRY_MS * 3);
    expect(args.onReload.mock.calls.filter(([r]) => r.reason === 'start-frozen')).toHaveLength(1);
    expect(retryLogs().map((l) => l.outcome)).toEqual(['retried', 'still-frozen']);
  });

  it('logs recovered when the clock moves after the retry', () => {
    const el = frozenEl();
    const { args } = startFrozen(el);
    advance(START_FROZEN_RETRY_MS + 3000);
    expect(args.onReload).toHaveBeenCalledTimes(1);
    advance(2000, () => { el.currentTime += 0.5; });
    expect(retryLogs().map((l) => l.outcome)).toEqual(['retried', 'recovered']);
  });

  it('shows the Starting… overlay instead of a black frame while it waits', () => {
    const { hook } = startFrozen(frozenEl());
    expect(hook.result.current.overlayProps.shouldRender).toBe(false); // a normal start is not flashed at
    advance(4500);
    const o = hook.result.current.overlayProps;
    expect(o.shouldRender).toBe(true);
    expect(o.isVisible).toBe(true);
    expect(o.status).toBe('startup');
    expect(o.waitingToPlay).toBe(true);
  });

  it('takes the overlay away when the clock moves', () => {
    const el = frozenEl();
    const { hook } = startFrozen(el);
    advance(4500);
    expect(hook.result.current.overlayProps.shouldRender).toBe(true);
    advance(2000, () => { el.currentTime += 0.5; });
    expect(hook.result.current.overlayProps.shouldRender).toBe(false);
  });
});

describe('what the retry must leave alone', () => {
  const settle = (args) => { advance(START_FROZEN_RETRY_MS * 2); return args.onReload; };

  it('a paused element', () => {
    const { args } = startFrozen(frozenEl({ paused: true }));
    expect(settle(args)).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
    expect(retryLogs()).toHaveLength(0);
  });

  it("the viewer's pause", () => {
    const { args } = startFrozen(frozenEl(), { isPaused: true, pauseIntent: 'user' });
    expect(settle(args)).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
  });

  it('a seek in flight', () => {
    const { args } = startFrozen(frozenEl({ seeking: true }));
    expect(settle(args)).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
  });

  it('a clock that is moving', () => {
    const el = frozenEl();
    const { args } = startFrozen(el);
    advance(START_FROZEN_RETRY_MS * 2, () => { el.currentTime += 0.3; });
    expect(args.onReload).not.toHaveBeenCalled();
    expect(retryLogs()).toHaveLength(0);
  });

  it('a playhead that is past the start (the stall ladder owns it)', () => {
    const { args } = startFrozen(frozenEl({ currentTime: 300 }), { seconds: 300 });
    expect(settle(args)).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
  });

  it('a download that is still making progress', () => {
    const el = frozenEl({ readyState: 1, networkState: 2 });
    const ranges = [[0, 1]];
    Object.defineProperty(el, 'buffered', { get: () => ({ length: 1, start: () => ranges[0][0], end: () => ranges[0][1] }) });
    const { args } = startFrozen(el);
    advance(START_FROZEN_RETRY_MS * 2, () => { ranges[0][1] += 2; el._fire('progress'); });
    expect(args.onReload).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
    expect(retryLogs()).toHaveLength(0);
  });

  it.each([
    ['a DASH item', { format: 'dash_video' }],
    ['a live item', { isLive: true }],
    ['a continuous item', { continuous: true }],
    ['a photo', { format: 'image', mediaType: 'image' }],
  ])('%s', (_name, metaPatch) => {
    const el = frozenEl();
    const base = baseArgs(el);
    const { args } = startFrozen(el, { meta: { ...base.meta, ...metaPatch } });
    expect(settle(args)).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
    expect(retryLogs()).toHaveLength(0);
  });

  // Living-room TV, 2026-12-25: the spinner covered the last second of every 5 s slide.
  it('shows no spinner over a photo, however long it is up', () => {
    const el = frozenEl({ duration: 0 });
    const base = baseArgs(el);
    const { hook } = startFrozen(el, { meta: { ...base.meta, format: 'image', mediaType: 'image' } });
    for (let s = 0; s < 40; s += 1) {
      advance(1000);
      expect(hook.result.current.overlayProps.shouldRender).toBe(false);
    }
  });

  it('an item with no media element', () => {
    const { args } = startFrozen(frozenEl(), { disabled: true });
    expect(settle(args)).not.toHaveBeenCalled();
  });

  it('a start the ledger refuses: logs it, does not retry', () => {
    ledger = createRecoveryLedger({ now: () => fakeNow, cooldownMs: 0, maxAttempts: 0 });
    _setSharedLedgerForTests(ledger);
    const { args } = startFrozen(frozenEl());
    advance(START_FROZEN_RETRY_MS + 3000);
    expect(args.onReload).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'start-frozen' }));
    expect(retryLogs()[0]).toMatchObject({ outcome: 'exhausted' });
  });
});
