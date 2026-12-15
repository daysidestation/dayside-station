// @vitest-environment dayside-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }),
}));

import { useStudioPlayback, SEEK_THROTTLE_MS } from './useStudioPlayback.js';
import { createNoteStore } from '../../noteStore.js';
import { dispatchTransportFrame, LOAD_PART_ROWS } from '../../pianoTransport.js';

const T0 = 1_800_000_000_000;

const TAKE = [
  { t: 0, type: 'cc', controller: 64, value: 127 },
  { t: 0, type: 'note_on', note: 60, velocity: 80 },
  { t: 500, type: 'note_off', note: 60, velocity: 0 },
  { t: 500, type: 'note_on', note: 64, velocity: 70 },
  { t: 1000, type: 'note_off', note: 64, velocity: 0 },
];

let calls;
function installApp({ seq = true } = {}) {
  calls = [];
  window.dayside = {
    piano: {
      subscribe: () => () => {},
      send: () => true,
      ...(seq ? {
        seq: (m, a) => {
          calls.push([m, a]);
          if (m === 'seq.load') return { ok: true, loaded: a.part === a.parts - 1, events: 5, durationMs: 1000 };
          return { ok: true };
        },
      } : {}),
    },
  };
}

function render(events = TAKE) {
  const notes = createNoteStore();
  const hook = renderHook(({ ev }) => useStudioPlayback({ id: 'take-1', events: ev, notes }), {
    initialProps: { ev: events },
  });
  return { ...hook, notes };
}

const frame = (f) => act(() => { dispatchTransportFrame({ type: 'seq.state', id: 'studio:take-1', ...f }); });

describe('useStudioPlayback', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete window.dayside;
  });

  it('loads the take into the app and plays it there', () => {
    installApp();
    const { result } = render();
    expect(result.current.mode).toBe('bridge');
    expect(calls[0][0]).toBe('seq.load');
    expect(calls[0][1].rows[0]).toEqual([0, 0xb0, 64, 127]);
    act(() => { result.current.play(); });
    expect(calls.at(-1)).toEqual(['seq.play', { fromMs: 0, speed: 1 }]);
    expect(result.current.isPlaying).toBe(true);
  });

  it('a long take goes in parts', () => {
    installApp();
    const long = [];
    for (let i = 0; i < LOAD_PART_ROWS + 10; i++) long.push({ t: i, type: 'note_on', note: 60, velocity: 1 });
    render(long);
    const loads = calls.filter(([m]) => m === 'seq.load');
    expect(loads.map(([, a]) => [a.part, a.parts, a.rows.length])).toEqual([[0, 2, LOAD_PART_ROWS], [1, 2, 10]]);
  });

  it('draws the app\'s position into the note store, at the times the app plays them', () => {
    installApp();
    const { result, notes } = render();
    act(() => { result.current.play(); });
    frame({ state: 'playing', playing: true, posMs: 0, anchorPosMs: 0, anchorEpochMs: T0 + 3, speed: 1 });
    act(() => { vi.advanceTimersByTime(20); });
    const snap = notes.getSnapshot();
    expect(snap.activeNotes.get(60)).toEqual({ velocity: 80, timestamp: T0 + 3 });
    expect(snap.sustainPedal).toBe(true);
    act(() => { vi.advanceTimersByTime(600); });
    expect([...notes.getSnapshot().activeNotes.keys()]).toEqual([64]);
  });

  it('scrubbing sends at most one seek per throttle window, and always the last', () => {
    installApp();
    const { result } = render();
    act(() => {
      result.current.seek(100);
      result.current.seek(200);
      result.current.seek(300);
    });
    expect(calls.filter(([m]) => m === 'seq.seek').map(([, a]) => a.ms)).toEqual([100]);
    act(() => { vi.advanceTimersByTime(SEEK_THROTTLE_MS); });
    expect(calls.filter(([m]) => m === 'seq.seek').map(([, a]) => a.ms)).toEqual([100, 300]);
    expect(result.current.positionRef.current).toBe(300);
  });

  it('a link drop from the app stops the display and says why', () => {
    installApp();
    const { result, notes } = render();
    act(() => { result.current.play(); });
    frame({ state: 'playing', playing: true, posMs: 0, anchorPosMs: 0, anchorEpochMs: T0, speed: 1 });
    act(() => { vi.advanceTimersByTime(20); });
    frame({ state: 'paused', playing: false, posMs: 20, anchorPosMs: 20, anchorEpochMs: T0 + 20, speed: 1, reason: 'link' });
    expect(result.current.isPlaying).toBe(false);
    expect(notes.getSnapshot().activeNotes.size).toBe(0);
  });

  it('the app\'s end frame ends playback', () => {
    installApp();
    const { result } = render();
    act(() => { result.current.play(); });
    frame({ state: 'ended', playing: false, posMs: 1000, anchorPosMs: 1000, anchorEpochMs: T0 + 1000, speed: 1 });
    expect(result.current.ended).toBe(true);
    expect(result.current.isPlaying).toBe(false);
  });

  it('frames for another take are ignored', () => {
    installApp();
    const { result } = render();
    act(() => { result.current.play(); });
    act(() => { dispatchTransportFrame({ type: 'seq.state', id: 'studio:other', state: 'ended', playing: false }); });
    expect(result.current.isPlaying).toBe(true);
  });

  it('leaving the page stops the app\'s playback', () => {
    installApp();
    const { result, unmount } = render();
    act(() => { result.current.play(); });
    unmount();
    expect(calls.at(-1)[0]).toBe('seq.stop');
  });

  it('without the app\'s sequencer, plays the visual only on a local clock and ends', () => {
    installApp({ seq: false });
    const { result, notes } = render();
    expect(result.current.mode).toBe('visual');
    act(() => { result.current.play(); });
    act(() => { vi.advanceTimersByTime(20); });
    expect(notes.getSnapshot().activeNotes.has(60)).toBe(true);
    act(() => { vi.advanceTimersByTime(1100); });
    expect(result.current.ended).toBe(true);
    expect(notes.getSnapshot().activeNotes.size).toBe(0);
  });
});
