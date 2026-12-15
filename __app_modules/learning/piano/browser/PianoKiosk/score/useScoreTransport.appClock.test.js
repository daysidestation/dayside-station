// @vitest-environment dayside-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useScoreTransport, SEQ_PREROLL_MS, timelineToRows } from './useScoreTransport.js';
import { dispatchTransportFrame } from '../pianoTransport.js';

let calls;
function installSequencer({ refuse = [] } = {}) {
  calls = [];
  window.dayside = {
    piano: {
      seq: (method, arg) => {
        calls.push({ method, arg: JSON.parse(JSON.stringify(arg || {})) });
        if (refuse.includes(method)) return { ok: false, error: 'refused' };
        if (method === 'seq.load') return { ok: true, loaded: arg.part === arg.parts - 1 };
        return { ok: true };
      },
    },
  };
}
const methods = () => calls.map((c) => c.method);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  vi.setSystemTime(0);
});
afterEach(() => {
  cleanup();
  delete window.dayside;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const MIXED = [
  { t: 0, index: 0, kind: 'step' },
  { t: 0, type: 'note_on', note: 60, velocity: 80 },
  { t: 480, type: 'note_off', note: 60 },
  { t: 500, index: 1, kind: 'step' },
  { t: 500, type: 'note_on', note: 64 },
  { t: 980, type: 'note_off', note: 64 },
];

describe('timelineToRows', () => {
  it('keeps only notes, in timeline order, shifted by the pre-roll, on channel 1', () => {
    expect(timelineToRows(MIXED)).toEqual([
      [SEQ_PREROLL_MS, 0x90, 60, 80],
      [SEQ_PREROLL_MS + 480, 0x80, 60, 0],
      [SEQ_PREROLL_MS + 500, 0x90, 64, 80],
      [SEQ_PREROLL_MS + 980, 0x80, 64, 0],
    ]);
  });

  it('clamps velocity and pitch into MIDI range and rounds times', () => {
    expect(timelineToRows([{ t: 10.6, type: 'note_on', note: 200, velocity: 300 }]))
      .toEqual([[SEQ_PREROLL_MS + 11, 0x90, 127, 127]]);
  });
});

describe('useScoreTransport on the app clock', () => {
  it('loads the notes once and plays them on the app; the page never schedules a note', () => {
    installSequencer();
    const sched = [];
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true, onSchedule: (e) => sched.push(e) }));
    expect(result.current.clock).toBe('app');
    expect(methods()).toEqual(['seq.load']);
    act(() => result.current.play());
    expect(calls[1]).toEqual({ method: 'seq.play', arg: { fromMs: SEQ_PREROLL_MS, speed: 1 } });
    act(() => vi.advanceTimersByTime(1200));
    expect(sched).toEqual([]);
  });

  it('still fires the visual plane at due time', () => {
    installSequencer();
    const fired = [];
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true, onEvent: (e) => fired.push(e.kind ?? e.type) }));
    act(() => result.current.play());
    act(() => vi.advanceTimersByTime(520));
    expect(fired).toEqual(['step', 'note_on', 'note_off', 'step', 'note_on']);
  });

  it('a start planned in the future (count-in) begins that far inside the pre-roll', () => {
    installSequencer();
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true }));
    act(() => result.current.play({ atPerfMs: 300 }));
    expect(calls.at(-1)).toEqual({ method: 'seq.play', arg: { fromMs: SEQ_PREROLL_MS - 300, speed: 1 } });
  });

  it('a start a late timer reached (the count-in\'s go) begins that far into the music', () => {
    installSequencer();
    vi.setSystemTime(1000);
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true }));
    act(() => result.current.play({ atPerfMs: 880 }));
    expect(calls.at(-1)).toEqual({ method: 'seq.play', arg: { fromMs: SEQ_PREROLL_MS + 120, speed: 1 } });
    expect(result.current.getPosition()).toBe(120);
  });

    it('pause, seek and stop go to the app in musical time plus the pre-roll', () => {
    installSequencer();
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true }));
    act(() => result.current.play());
    act(() => vi.advanceTimersByTime(200));
    act(() => result.current.pause());
    act(() => result.current.seek(500));
    act(() => result.current.stop());
    expect(calls.slice(2)).toEqual([
      { method: 'seq.pause', arg: {} },
      { method: 'seq.seek', arg: { ms: SEQ_PREROLL_MS + 500 } },
      { method: 'seq.stop', arg: {} },
    ]);
  });

  it('a resume after pause plays from where it stopped', () => {
    installSequencer();
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true }));
    act(() => result.current.play());
    act(() => vi.advanceTimersByTime(300));
    act(() => result.current.pause());
    act(() => result.current.play());
    expect(calls.at(-1)).toEqual({ method: 'seq.play', arg: { fromMs: SEQ_PREROLL_MS + 300, speed: 1 } });
  });

  it('stops the app before onDone, so onDone may restart a loop', () => {
    installSequencer();
    let api;
    const order = [];
    const { result } = renderHook(() => useScoreTransport({
      timeline: MIXED, appClock: true,
      onDone: () => { order.push(`done after ${methods().at(-1)}`); api.seek(0); api.play(); },
    }));
    api = result.current;
    act(() => result.current.play());
    act(() => vi.advanceTimersByTime(1100));
    expect(order).toEqual(['done after seq.stop']);
    expect(methods().slice(-2)).toEqual(['seq.seek', 'seq.play']);
  });

  it('follows a small correction from the app, and ignores a frame that disagrees by more', () => {
    installSequencer();
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true }));
    const id = calls[0].arg.id;
    act(() => result.current.play());
    act(() => vi.advanceTimersByTime(100));
    // The app anchored 20 ms after the page did: position reads 20 ms less.
    act(() => { dispatchTransportFrame({ type: 'seq.state', id, playing: true, anchorPosMs: SEQ_PREROLL_MS, anchorEpochMs: 20, speed: 1 }); });
    expect(result.current.getPosition()).toBe(80);
    // A stale frame from before a seek must not pull the cursor back.
    act(() => { dispatchTransportFrame({ type: 'seq.state', id, playing: true, anchorPosMs: SEQ_PREROLL_MS + 900, anchorEpochMs: 100, speed: 1 }); });
    expect(result.current.getPosition()).toBe(80);
    // Another take's frames are not ours.
    act(() => { dispatchTransportFrame({ type: 'seq.state', id: 'studio:x', playing: true, anchorPosMs: SEQ_PREROLL_MS, anchorEpochMs: 50, speed: 1 }); });
    expect(result.current.getPosition()).toBe(80);
  });

  it('reports the app\'s end-of-play summary for this take', () => {
    installSequencer();
    const ended = [];
    renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true, onAppEnded: (m) => ended.push(m) }));
    const id = calls[0].arg.id;
    act(() => { dispatchTransportFrame({ type: 'seq.ended', id, reason: 'end', summary: { events: 4, late: { n: 4, p95: 1 } } }); });
    act(() => { dispatchTransportFrame({ type: 'seq.ended', id: 'other', reason: 'end', summary: {} }); });
    expect(ended).toEqual([{ reason: 'end', summary: { events: 4, late: { n: 4, p95: 1 } } }]);
  });

  it('a new timeline while playing is loaded and played on from the same position', () => {
    installSequencer();
    let tl = MIXED;
    const { result, rerender } = renderHook(() => useScoreTransport({ timeline: tl, appClock: true }));
    act(() => result.current.play());
    act(() => vi.advanceTimersByTime(300));
    tl = MIXED.map((e) => ({ ...e }));
    rerender();
    expect(methods().slice(-2)).toEqual(['seq.load', 'seq.play']);
    expect(calls.at(-1).arg.fromMs).toBe(SEQ_PREROLL_MS + 300);
  });

  it('a timeline without notes (the silent Polish run) loads nothing and stays on the page clock', () => {
    installSequencer();
    const { result } = renderHook(() => useScoreTransport({ timeline: [{ t: 0, index: 0, kind: 'step' }], appClock: true }));
    expect(result.current.clock).toBe('page');
    act(() => result.current.play());
    expect(calls).toEqual([]);
  });

  it('without the app (desktop, older app) it schedules on the page as before', () => {
    const sched = [];
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true, onSchedule: (e) => sched.push(e.note) }));
    expect(result.current.clock).toBe('page');
    act(() => result.current.play());
    expect(sched).toEqual([60]);
  });

  it('falls back to the page when the app refuses the load', () => {
    installSequencer({ refuse: ['seq.load'] });
    const sched = [];
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true, onSchedule: (e) => sched.push(e.note) }));
    expect(result.current.clock).toBe('page');
    act(() => result.current.play());
    expect(sched).toEqual([60]);
  });

  it('falls back to the page for this run when the app refuses to play', () => {
    installSequencer({ refuse: ['seq.play'] });
    const sched = [];
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true, onSchedule: (e) => sched.push(e.note) }));
    act(() => result.current.play());
    expect(result.current.clock).toBe('page');
    expect(sched).toEqual([60]);
  });

  it('leaving stops the app', () => {
    installSequencer();
    const { unmount } = renderHook(() => useScoreTransport({ timeline: MIXED, appClock: true }));
    unmount();
    expect(methods().at(-1)).toBe('seq.stop');
  });

  it('without appClock nothing goes to the app', () => {
    installSequencer();
    const { result } = renderHook(() => useScoreTransport({ timeline: MIXED, onSchedule: () => {} }));
    act(() => result.current.play());
    expect(calls).toEqual([]);
    expect(result.current.clock).toBe('page');
  });
});
