import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// A phone intake item (remote timeline) plays an endless live stream: its
// element fires `waiting`/`stalled` whenever the relay hiccups, and none of it
// says anything about the book. With resilience disabled for the item, the
// overlay must not show a buffering spinner nor report
// playback.stall_threshold_exceeded (office-tv 2026-12-09 08:01:36).

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => api);

import { useMediaResilience } from './useMediaResilience.js';
import { makeFakeEl } from './__testHelpers/fakeMediaEl.js';

beforeEach(() => { vi.useFakeTimers(); api.DaysideAPI.mockResolvedValue({}); });
afterEach(() => { vi.useRealTimers(); });

const args = (el, disabled) => ({
  onReload: vi.fn(), onExhausted: vi.fn(),
  meta: { contentId: 'intake:phone-1', format: 'audio', mediaType: 'audio', title: 'Test Book' },
  waitKey: 'intake:phone-1:0', playbackSessionKey: `session-${disabled}`,
  disabled, getMediaEl: () => el, seconds: 600, isPaused: false, isSeeking: false,
  pauseIntent: null, mediaTypeHint: 'audio', registrationSignal: {},
});

describe('useMediaResilience disabled (remote timeline)', () => {
  it('ignores the stream element buffering', async () => {
    const el = makeFakeEl({ paused: false, currentTime: 12, duration: Infinity });
    const { result } = renderHook(() => useMediaResilience(args(el, true)));
    await act(async () => { el._fire('playing'); el._fire('waiting'); el._fire('stalled'); });
    expect(result.current.overlayProps.stalled).toBe(false);
    expect(result.current.overlayProps.waitingToPlay).toBe(false);
  });

  it('still reports buffering for an ordinary item', async () => {
    const el = makeFakeEl({ paused: false, currentTime: 12, duration: 300 });
    const { result } = renderHook(() => useMediaResilience(args(el, false)));
    await act(async () => { el._fire('playing'); el._fire('waiting'); });
    expect(result.current.overlayProps.stalled).toBe(true);
  });
});
