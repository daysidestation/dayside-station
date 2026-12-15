import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const socket = vi.hoisted(() => ({ listeners: new Set() }));
const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));

vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', async () => {
  const React = await import('react');
  return {
    useWebSocketSubscription: (_topic, callback) => React.useEffect(() => {
      socket.listeners.add(callback);
      return () => socket.listeners.delete(callback);
    }, [callback]),
  };
});
vi.mock('../../../../../frontend/src/lib/api.mjs', () => api);

import { REMOTE_RECONCILE_MS, useRemoteTimeline } from './useRemoteTimeline.js';

const push = (type, data) => act(() => { for (const fn of socket.listeners) fn({ topic: 'intake:session', type, data }); });

const intake = {
  id: 'intake:phone-1', format: 'audio', title: 'Test Book', isLive: true,
  metadata: { timeline: 'remote', intakeId: 'phone-1', artist: 'Test Author', album: 'Test Book',
    positionMs: 600000, durationMs: 3600000, playbackState: 'paused' },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
  socket.listeners.clear();
  api.DaysideAPI.mockReset();
  api.DaysideAPI.mockImplementation((path) => (path.endsWith('/command')
    ? Promise.resolve({ ok: true })
    : Promise.reject(new Error('HTTP 404'))));
});
afterEach(() => { vi.useRealTimers(); });

describe('useRemoteTimeline', () => {
  it('starts at the metadata position and duration, paused', () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    expect(result.current.seconds).toBe(600);
    expect(result.current.duration).toBe(3600);
    expect(result.current.isPaused).toBe(true);
  });

  it('follows pushes for its source and ticks forward while playing', () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    push('intake.session.progressed', { sourceId: 'phone-1', transport: 'playing', positionMs: 700000,
      track: { title: 'Test Book', artist: 'Test Author', album: 'Test Book', durationMs: 3600000 } });
    expect(result.current.seconds).toBe(700);
    expect(result.current.isPaused).toBe(false);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.seconds).toBe(703);
  });

  it('freezes when the phone pauses', () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    push('intake.session.progressed', { sourceId: 'phone-1', transport: 'paused', positionMs: 700000, track: {} });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current.seconds).toBe(700);
  });

  it('ignores another phone', () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    push('intake.session.progressed', { sourceId: 'other', transport: 'playing', positionMs: 1, track: {} });
    expect(result.current.seconds).toBe(600);
  });

  it('takes the track a changed session names', () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    push('intake.session.changed', { sourceId: 'phone-1', transport: 'playing', positionMs: 0,
      track: { title: 'Next Book', artist: 'Next Author', album: 'Next Album', durationMs: 1000000 } });
    expect(result.current.track).toEqual({ title: 'Next Book', artist: 'Next Author', album: 'Next Album' });
    expect(result.current.duration).toBe(1000);
  });

  it('shows a command at once and posts it', async () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    await act(async () => { await result.current.send('play'); });
    expect(result.current.isPaused).toBe(false);
    expect(api.DaysideAPI).toHaveBeenCalledWith('api/v1/intake/phone-1/command', { command: 'play' }, 'POST');
    await act(async () => { await result.current.send('next'); });
    expect(result.current.seconds).toBe(615);
  });

  it('re-reads the session after a command, so a command the phone never got does not stick', async () => {
    const { result } = renderHook(() => useRemoteTimeline({ ...intake, metadata: { ...intake.metadata, playbackState: 'playing' } }));
    api.DaysideAPI.mockImplementation((path) => (path.endsWith('/command')
      ? Promise.resolve({ ok: true })
      : Promise.resolve({ ok: true, session: { sourceId: 'phone-1', transport: 'playing', positionMs: 610000, track: {} } })));
    await act(async () => { await result.current.send('pause'); });
    expect(result.current.isPaused).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(REMOTE_RECONCILE_MS); });
    expect(result.current.isPaused).toBe(false);
    const reads = api.DaysideAPI.mock.calls.filter(([p]) => p === 'api/v1/intake/phone-1');
    expect(reads.length).toBeGreaterThanOrEqual(2);
  });

  it('reads the live session once on mount', async () => {
    api.DaysideAPI.mockImplementation((path) => (path === 'api/v1/intake/phone-1'
      ? Promise.resolve({ ok: true, session: { sourceId: 'phone-1', transport: 'playing', positionMs: 900000, track: {} } })
      : Promise.resolve({ ok: true })));
    const { result } = renderHook(() => useRemoteTimeline(intake));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.seconds).toBe(900);
    expect(result.current.isPaused).toBe(false);
  });

  it('stays on screen, stopped, when the session ends', () => {
    const { result } = renderHook(() => useRemoteTimeline(intake));
    push('intake.session.ended', { sourceId: 'phone-1' });
    expect(result.current.ended).toBe(true);
    expect(result.current.isPaused).toBe(true);
    expect(result.current.seconds).toBe(600);
  });
});
