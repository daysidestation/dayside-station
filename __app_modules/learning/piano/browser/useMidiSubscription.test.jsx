import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useMidiSubscription } from './useMidiSubscription.js';

const midi = vi.hoisted(() => ({ receive: null }));
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_topic, receive) => { midi.receive = receive; },
}));

afterEach(() => { cleanup(); vi.useRealTimers(); });

it('observes only current input while retaining bounded history across sessions', () => {
  vi.useFakeTimers({ now: 100_000 });
  let current = true;
  const observeInput = vi.fn();
  const { result } = renderHook(() => useMidiSubscription({
    isCurrent: () => current,
    observeInput,
    keepMs: 10_000,
    before: [{ note: 59, startTime: 99_000 }],
  }));
  const note = { topic: 'midi', type: 'note', data: { event: 'note_on', note: 60, velocity: 80 } };
  const session = { topic: 'midi', type: 'session', data: { event: 'session_start' } };
  act(() => midi.receive(note));
  expect(observeInput).toHaveBeenCalledWith(note);
  expect(result.current.activeNotes.has(60)).toBe(true);
  act(() => midi.receive(session));
  expect(result.current.noteHistory).toMatchObject([{ note: 59, endTime: 100_000 }, { note: 60, endTime: 100_000 }]);
  current = false;
  act(() => { midi.receive(note); vi.advanceTimersByTime(12_000); });
  expect(observeInput).toHaveBeenCalledTimes(2);
  expect(result.current.activeNotes.size).toBe(0);
  expect(result.current.noteHistory).toHaveLength(2);
  current = true;
  act(() => vi.advanceTimersByTime(2_000));
  expect(result.current.noteHistory).toEqual([]);
});
