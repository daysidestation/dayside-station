// A playing item whose playhead never moves (a black video at 0:00 that every health signal calls "playing")
// leaves `playback.playhead-frozen` with the media element's state, beside the older `playback-stall-observed`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createIdleSessionSnapshot } from '@shared-contracts/media/shapes.mjs';

const warn = vi.fn();
vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { warn: (...a) => warn(...a), info: vi.fn(), debug: vi.fn(), error: vi.fn(), child: () => log };
  return { default: () => log };
});
vi.mock('../../../../frontend/src/lib/diagnostics/autoReport.js', () => ({ autoReport: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));

import { useSessionStatePublisher } from './useSessionStatePublisher.js';

const playingAtZero = () => ({
  ...createIdleSessionSnapshot({ sessionId: 's-1', ownerId: 'tv-1' }),
  state: 'playing', position: 0,
  currentItem: { contentId: 'plex:615537', title: 'Film', duration: 5660, format: 'video' },
});

describe('useSessionStatePublisher: frozen playhead', () => {
  beforeEach(() => { vi.useFakeTimers(); warn.mockClear(); document.body.innerHTML = ''; });
  afterEach(() => { vi.useRealTimers(); });

  function run() {
    let current = playingAtZero();
    let onChange = null;
    renderHook(() => useSessionStatePublisher({
      deviceId: 'tv-1',
      getSnapshot: () => current,
      subscribe: ({ onChange: cb }) => { onChange = cb; return () => {}; },
    }));
    for (let i = 0; i < 8; i += 1) {
      act(() => { vi.advanceTimersByTime(10_000); onChange?.(); vi.advanceTimersByTime(1_000); });
    }
  }

  it('logs the element state beside the stall line when the playhead does not move', () => {
    const video = document.createElement('video');
    document.body.appendChild(video);
    run();
    const events = warn.mock.calls.map(([event]) => event);
    expect(events).toContain('playback-stall-observed');
    const frozen = warn.mock.calls.find(([event]) => event === 'playback.playhead-frozen');
    expect(frozen, 'playback.playhead-frozen logged').toBeTruthy();
    expect(frozen[1]).toMatchObject({
      deviceId: 'tv-1', contentId: 'plex:615537', position: 0, tag: 'video',
      readyState: 0, networkState: expect.any(Number), paused: true,
    });
    expect(frozen[1].stalledForMs).toBeGreaterThanOrEqual(60_000);
  });

  it('still logs, with no element fields, when no media element is mounted', () => {
    run();
    const frozen = warn.mock.calls.find(([event]) => event === 'playback.playhead-frozen');
    expect(frozen[1]).toMatchObject({ tag: null, readyState: null });
  });
});
