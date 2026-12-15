// @vitest-environment daylight-dom
import { act, renderHook, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useRunDemonstration, { DEMO_LEAD_MS } from './useRunDemonstration.js';

// The coach's Listen on the Dayside Station app's clock (app 49+): the app plays the passage, and a
// key that ends it leaves that key's pitch sounding (seq.stop {keep}) for the page to release.
const midi = vi.hoisted(() => ({ sendNoteAt: vi.fn(), sendNoteOffAt: vi.fn(), sendPanic: vi.fn() }));
vi.mock('../../PianoMidiContext.jsx', () => ({ usePianoMidi: () => midi }));

const expectation = { tempoMap: [{ onsetQuarter: 0, bpm: 60 }],
  events: [[60, 64], [62, 65]].map((chord, index) => ({ onsetQuarter: index, durationQuarters: 1,
    notes: chord.map((note) => ({ midi: note, durationQuarters: 1 })) })) };

let calls;
function installApp(features) {
  calls = [];
  window.daylight = { piano: { seq: (method, arg) => {
    calls.push({ method, arg: JSON.parse(JSON.stringify(arg || {})) });
    if (method === 'seq.status') return features ? { ok: true, features } : { ok: true };
    if (method === 'seq.load') return { ok: true, loaded: arg.part === arg.parts - 1 };
    return { ok: true };
  } } };
}
const methods = () => calls.map((c) => c.method);

describe('useRunDemonstration on the app clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
    vi.setSystemTime(0);
    for (const fn of Object.values(midi)) fn.mockClear();
  });
  afterEach(() => { cleanup(); delete window.daylight; vi.useRealTimers(); vi.restoreAllMocks(); });
  const mount = () => renderHook(({ active }) => useRunDemonstration({ expectation, active, playing: true }), { initialProps: { active: true } });

  it('plays on the app: the page sends no note itself', () => {
    installApp(['keep', 'open', 'queue', 'trim']);
    mount();
    act(() => { vi.advanceTimersByTime(DEMO_LEAD_MS + 1500); });
    expect(methods()).toContain('seq.load');
    expect(methods()).toContain('seq.play');
    expect(midi.sendNoteAt).not.toHaveBeenCalled();
  });

  it('a key ends it: the app keeps the child\'s pitch, the page releases it when the key comes up, no panic', () => {
    installApp(['keep', 'open', 'queue', 'trim']);
    const view = mount();
    act(() => { vi.advanceTimersByTime(DEMO_LEAD_MS + 1200); });
    act(() => view.result.current.releaseForKey([65]));
    const stopCall = calls.find((c) => c.method === 'seq.stop');
    expect(stopCall.arg).toEqual({ keep: [65] });
    view.rerender({ active: false });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(midi.sendPanic).not.toHaveBeenCalled();
    expect(midi.sendNoteOffAt).not.toHaveBeenCalled();
    act(() => view.result.current.releaseKept([65]));
    expect(midi.sendNoteOffAt.mock.calls.map(([note]) => note)).toEqual([65]);
  });

  it('Stop without a key stops the app and sends no panic', () => {
    installApp(['keep', 'open', 'queue', 'trim']);
    const view = mount();
    act(() => { vi.advanceTimersByTime(DEMO_LEAD_MS + 500); });
    view.rerender({ active: false });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(methods()).toContain('seq.stop');
    expect(midi.sendPanic).not.toHaveBeenCalled();
  });

  it('an app without keep stays on the page clock', () => {
    installApp(null);
    mount();
    act(() => { vi.advanceTimersByTime(DEMO_LEAD_MS + 1500); });
    expect(methods()).not.toContain('seq.load');
    expect(midi.sendNoteAt).toHaveBeenCalled();
  });
});
