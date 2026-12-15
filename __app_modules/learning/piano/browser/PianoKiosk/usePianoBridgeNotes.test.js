// @vitest-environment dayside-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePianoBridgeNotes } from './usePianoBridgeNotes.js';

function installPagePiano() {
  const listeners = new Set();
  window.dayside = { piano: { send: vi.fn(() => true), subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  } } };
  const emit = (frame) => act(() => { for (const fn of listeners) fn(frame); });
  return { listeners, emit };
}

describe('usePianoBridgeNotes', () => {
  afterEach(() => { delete window.dayside; });

  it('routes a recreated lesson through the document bridge ', async () => {
    const { bridgeSendMidiAt, bridgeOutVerified } = await import('./bridgeMidiOut.js');
    const listeners = new Set();
    const send = vi.fn(() => true);
    window.dayside = { piano: { send, subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    } } };
    const emit = (frame) => act(() => { for (const fn of listeners) fn(frame); });
    const onNote = vi.fn();
    try {
      const first = renderHook(() => usePianoBridgeNotes({ onNote }));
      emit({ type: 'note.on', note: 60, velocity: 90, t: 77, ch: 9 });
      first.unmount();
      expect(onNote).toHaveBeenLastCalledWith('reset');
      expect(listeners.size).toBe(0);
      onNote.mockClear();
      const next = renderHook(() => usePianoBridgeNotes({ onNote }));
      emit({ type: 'note.on', note: 61, velocity: 91, t: 78, ch: 0 });
      expect(onNote).toHaveBeenCalledTimes(1);
      expect(onNote).toHaveBeenCalledWith('note_on', 61, 91, 78, 0);
      emit({ type: 'control.change', controller: 64, value: 127 });
      expect(onNote).toHaveBeenLastCalledWith('control_change', 64, 127, undefined, undefined);
      for (let i = 0; i < 3; i++) emit({ type: 'status', midiInOpen: true, speakerOk: false, outVerified: false });
      expect(next.result.current.speakerConnected).toBe(false);
      expect(bridgeSendMidiAt([240, 65, 247], 120)).toBe(true);
      expect(send).toHaveBeenCalledWith([240, 65, 247], 120);
      expect(bridgeOutVerified()).toBe(false);
      emit({ type: 'status', midiInOpen: false, speakerOk: true, outVerified: true });
      expect(onNote).toHaveBeenLastCalledWith('reset');
      expect(bridgeOutVerified()).toBe(true);
      next.unmount();
    } finally { delete window.dayside; }
  });

  it('is unavailable off the tablet, so the provider reads notes over Web MIDI', () => {
    const { result } = renderHook(() => usePianoBridgeNotes({ onNote: vi.fn() }));
    expect(result.current.unavailable).toBe(true);
    expect(result.current.link).toBe('idle');
    expect(result.current.speakerConnected).toBe(true);
    expect(result.current.sendSysex([240, 247])).toBe(false);
  });

  it('is available inside the app, and passes note.on / note.off with time and channel', () => {
    const { emit } = installPagePiano();
    const onNote = vi.fn();
    const { result } = renderHook(() => usePianoBridgeNotes({ onNote }));
    expect(result.current.unavailable).toBe(false);
    expect(result.current.link).toBe('connected');
    emit({ type: 'note.on', note: 60, velocity: 100, t: 1234, ch: 3 });
    expect(onNote).toHaveBeenLastCalledWith('note_on', 60, 100, 1234, 3);
    emit({ type: 'note.on', note: 62, velocity: 80 });
    expect(onNote).toHaveBeenLastCalledWith('note_on', 62, 80, undefined, undefined);
    emit({ type: 'note.off', note: 60, t: 1300 });
    expect(onNote).toHaveBeenLastCalledWith('note_off', 60, 0, 1300);
  });

  it('flips speakerConnected only after 3 consecutive speakerOk:false frames, and recovers on one true', () => {
    const { emit } = installPagePiano();
    const { result } = renderHook(() => usePianoBridgeNotes({ onNote: vi.fn() }));
    emit({ type: 'status', speakerOk: false });
    emit({ type: 'status', speakerOk: false });
    expect(result.current.speakerConnected).toBe(true);
    emit({ type: 'status', speakerOk: true });
    emit({ type: 'status', speakerOk: false });
    emit({ type: 'status', speakerOk: false });
    expect(result.current.speakerConnected).toBe(true);
    emit({ type: 'status', speakerOk: false });
    expect(result.current.speakerConnected).toBe(false);
    emit({ type: 'status', speakerOk: true });
    expect(result.current.speakerConnected).toBe(true);
  });

  it('sends SysEx through the page bridge, repeated with 30 ms spacing', () => {
    installPagePiano();
    const { result } = renderHook(() => usePianoBridgeNotes({ onNote: vi.fn() }));
    expect(result.current.sendSysex([240, 65, 247], 2)).toBe(true);
    expect(window.dayside.piano.send.mock.calls).toEqual([[[240, 65, 247], 0], [[240, 65, 247], 30]]);
  });
});
