// @vitest-environment dayside-dom
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const info = vi.fn(); const warn = vi.fn();
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ info, warn, sampled: vi.fn(), debug: vi.fn() }) }),
}));
const { useMashWatch } = await import('./useMashWatch.js');

function bus() {
  let cb = null;
  return { subscribe: (f) => { cb = f; return () => { cb = null; }; }, emit: (e) => cb?.(e), live: () => !!cb };
}
const smash = (b, t0 = 1000, base = 36) => { for (let i = 0; i < 9; i++) b.emit({ type: 'note_on', note: base + i, velocity: 90, time: t0 + i * 10 }); };
const on = { enabled: true, on: [{ do: 'log' }, { do: 'toast', message: 'Gentle hands.' }, { do: 'mute', seconds: 10, after: 2 }, { do: 'friction', after: 3 }, { do: 'home', after: 3 }] };

beforeEach(() => { info.mockClear(); warn.mockClear(); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

describe('useMashWatch', () => {
  it('a burst on the home screen logs piano.mash.burst with screen and learner', () => {
    const b = bus();
    renderHook(() => useMashWatch({ subscribe: b.subscribe, mashing: on, learnerId: 'kid', context: () => ({ screen: 'home' }) }));
    act(() => smash(b));
    const call = info.mock.calls.find(([e]) => e === 'piano.mash.burst');
    expect(call).toBeTruthy();
    expect(call[1]).toMatchObject({ kind: 'cluster', burst: 1, screen: 'home', learner: 'kid' });
  });

  it('shows the toast, then clears it', () => {
    const b = bus();
    const { result } = renderHook(() => useMashWatch({ subscribe: b.subscribe, mashing: on }));
    act(() => smash(b));
    expect(result.current.toast).toBe('Gentle hands.');
    act(() => { vi.advanceTimersByTime(6000); });
    expect(result.current.toast).toBeNull();
  });

  it('escalates: mute on the 2nd burst, restored by its timer; friction and home on the 3rd', () => {
    const b = bus();
    const send = vi.fn(() => true); const friction = vi.fn(); const goHome = vi.fn();
    renderHook(() => useMashWatch({ subscribe: b.subscribe, mashing: { ...on, detect: { rearmMs: 1000 } }, sendLocalControl: send, friction, goHome }));
    act(() => smash(b, 1000));
    expect(send).not.toHaveBeenCalled();
    act(() => smash(b, 5000));
    expect(send).toHaveBeenLastCalledWith(false);
    act(() => { vi.advanceTimersByTime(10000); });
    expect(send).toHaveBeenLastCalledWith(true);
    act(() => smash(b, 30000));
    expect(friction).toHaveBeenCalledWith('piano-mash', expect.any(Object));
    expect(goHome).toHaveBeenCalledTimes(1);
  });

  it('restores local control on unmount while muted', () => {
    const b = bus();
    const send = vi.fn(() => true);
    const { unmount } = renderHook(() => useMashWatch({ subscribe: b.subscribe, mashing: { ...on, detect: { rearmMs: 1000 } }, sendLocalControl: send }));
    act(() => { smash(b, 1000); smash(b, 5000); });
    expect(send).toHaveBeenLastCalledWith(false);
    unmount();
    expect(send).toHaveBeenLastCalledWith(true);
  });

  it('ignores machine notes (a rhythm loop on channel 10 never reads as mashing)', () => {
    const b = bus();
    renderHook(() => useMashWatch({ subscribe: b.subscribe, mashing: on }));
    act(() => { for (let i = 0; i < 9; i++) b.emit({ type: 'note_on', note: 36 + i, velocity: 90, time: 1000 + i * 10, channel: 9 }); });
    expect(info.mock.calls.some(([e]) => e === 'piano.mash.burst')).toBe(false);
  });

  it('is inert with no config, a disabled config, or a learner switched off', () => {
    for (const [mashing, learnerId] of [[null, 'a'], [{ enabled: false }, 'a'], [{ ...on, learners: { a: { enabled: false } } }, 'a']]) {
      const b = bus();
      const { unmount } = renderHook(() => useMashWatch({ subscribe: b.subscribe, mashing, learnerId }));
      expect(b.live()).toBe(false);
      unmount();
    }
  });

  it('rate-limits notify by cooldownMinutes', () => {
    const b = bus(); const notify = vi.fn();
    let t = 0;
    renderHook(() => useMashWatch({ subscribe: b.subscribe, notify, now: () => t, mashing: { enabled: true, detect: { rearmMs: 1000 }, on: [{ do: 'notify', cooldownMinutes: 30 }] } }));
    t = 100000; act(() => smash(b, 1000));
    t = 160000; act(() => smash(b, 5000));
    expect(notify).toHaveBeenCalledTimes(1);
    t = 100000 + 31 * 60000; act(() => smash(b, 90000));
    expect(notify).toHaveBeenCalledTimes(2);
  });
});
