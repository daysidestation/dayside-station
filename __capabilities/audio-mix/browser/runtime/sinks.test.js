import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mediaElementSink, fadingElementSink, guardedElementSink, webAudioSink, midiCc7Sink, __resetSinkLogsForTests } from './sinks.js';
import { __setMixLoggerForTests } from './mixLog.js';

describe('sinks', () => {
  let logger;
  beforeEach(() => {
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    __setMixLoggerForTests(logger);
    __resetSinkLogsForTests();
  });

  it('element sink clamps above 1 and logs the clamp once per asset', () => {
    const el = { volume: 0.5, muted: false };
    const sink = mediaElementSink(el);
    expect(sink.kind).toBe('media-element');
    sink.apply(1.9, { assetKey: 'plex:1' });
    sink.apply(1.9, { assetKey: 'plex:1' });
    expect(el.volume).toBe(1);
    expect(el.muted).toBe(false);
    const clampLogs = logger.warn.mock.calls.filter(([e]) => e === 'audio-mix.trim-clamped');
    expect(clampLogs).toHaveLength(1);
  });

  it('fading element sink: element volume = mix gain × fade; a fade never mutes, a silent mix does', () => {
    const el = { volume: 1, muted: false };
    const sink = fadingElementSink(el, { fade: 0 });
    sink.apply(0.5, { assetKey: 'menu' });
    expect(el.volume).toBe(0);
    expect(el.muted).toBe(false);
    sink.setFade(0.5);
    expect(el.volume).toBeCloseTo(0.25, 6);
    expect(sink.getFade()).toBe(0.5);
    sink.setFade(1);
    sink.apply(0.2);
    expect(el.volume).toBeCloseTo(0.2, 6);
    sink.apply(0);
    expect(el.muted).toBe(true);
    sink.apply(2, { assetKey: 'menu' });
    expect(el.volume).toBe(1);
    expect(el.muted).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('audio-mix.trim-clamped', expect.objectContaining({ assetKey: 'menu' }));
  });

  it('guarded element sink: a foreign volume write is put back; dispose stops guarding', () => {
    const el = new EventTarget();
    el.volume = 1; el.muted = false;
    const sink = guardedElementSink(el);
    sink.apply(0.25, { assetKey: 'playlist:1' });
    expect(el.volume).toBe(0.25);
    el.volume = 0.8; // a shared Player writing its own volume on a new track
    el.dispatchEvent(new Event('volumechange'));
    expect(el.volume).toBe(0.25);
    sink.apply(0.5);
    expect(el.volume).toBe(0.5);
    sink.dispose();
    el.volume = 0.9;
    el.dispatchEvent(new Event('volumechange'));
    expect(el.volume).toBe(0.9);
  });

  it("guarded element sink: someone else's mute is a hold the binding never lifts; the mix's own mute is kept", () => {
    const el = new EventTarget();
    el.volume = 1; el.muted = false;
    const sink = guardedElementSink(el);
    sink.apply(0.5, {});
    // A lock mutes the element: the guard leaves it muted...
    el.muted = true; el.dispatchEvent(new Event('volumechange'));
    expect(el.muted).toBe(true);
    // ...and so does the next mix change (volume still follows).
    sink.apply(0.4, {});
    expect(el.muted).toBe(true);
    expect(el.volume).toBe(0.4);
    // The lock lifts its mute: the element is audible again.
    el.muted = false; el.dispatchEvent(new Event('volumechange'));
    expect(el.muted).toBe(false);
    // The mix's own mute (gain 0) is guarded: a foreign unmute is put back.
    sink.apply(0, {});
    expect(el.muted).toBe(true);
    el.muted = false; el.dispatchEvent(new Event('volumechange'));
    expect(el.muted).toBe(true);
    // And lifting it unmutes.
    sink.apply(0.5, {});
    expect(el.muted).toBe(false);
  });

  it('element sink mutes at 0 and unmutes when audible', () => {
    const el = { volume: 0.5, muted: false };
    const sink = mediaElementSink(el);
    sink.apply(0, {});
    expect(el.muted).toBe(true);
    expect(el.volume).toBe(0);
    sink.apply(0.25, {});
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(0.25);
  });

  it('CC7 sink sends round(gain·127) and reassert re-sends it', () => {
    const send = vi.fn();
    const sink = midiCc7Sink(send);
    sink.apply(0.5, {});
    expect(send).toHaveBeenLastCalledWith(7, 64);
    sink.reassert();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(7, 64);
    sink.apply(1.9, {});
    expect(send).toHaveBeenLastCalledWith(7, 127);
  });

  it('CC7 reassert before any value sends nothing', () => {
    const send = vi.fn();
    midiCc7Sink(send).reassert();
    expect(send).not.toHaveBeenCalled();
  });

  it('WebAudio sink ramps to the gain without clamping', () => {
    const setTargetAtTime = vi.fn();
    const node = { gain: { setTargetAtTime } };
    const sink = webAudioSink(node, { currentTime: 3 });
    sink.apply(1.9, {});
    expect(setTargetAtTime).toHaveBeenCalledWith(1.9, 3, 0.015);
  });
});
