// @vitest-environment dayside-dom
import { afterEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSessionVideo } from './useSessionVideo.js';

afterEach(() => vi.useRealTimers());

it('records a long-running selection when tracking starts and closes before the landing save', () => {
  vi.useFakeTimers();
  let close;
  const session = { sessionId: null, logEvent: vi.fn(), onPlaybackClosing: cb => { close = cb; } };
  const start = vi.fn(() => true);
  const hook = renderHook(() => useSessionVideo(session, 'race', start));
  vi.advanceTimersByTime(120000);
  expect(start).not.toHaveBeenCalled();
  session.sessionId = 's1';
  hook.rerender();
  hook.rerender();
  expect(start).toHaveBeenCalledExactlyOnceWith('race');
  close();
  hook.unmount();
  expect(session.logEvent).toHaveBeenCalledExactlyOnceWith('media_end', { contentId: 'race', source: 'video_player' });
});

it('skips browsed items and records the same selection again in a new session', () => {
  vi.useFakeTimers();
  const session = { sessionId: 's1', logEvent: vi.fn() };
  const start = vi.fn(() => true);
  const hook = renderHook(id => useSessionVideo(session, id, start), { initialProps: 'preview' });
  vi.advanceTimersByTime(5000);
  hook.rerender('race');
  vi.advanceTimersByTime(10000);
  expect(start).toHaveBeenCalledExactlyOnceWith('race');
  session.sessionId = 's2';
  hook.rerender('race');
  expect(start).toHaveBeenCalledTimes(2);
  expect(session.logEvent).not.toHaveBeenCalled();
  hook.unmount();
});
