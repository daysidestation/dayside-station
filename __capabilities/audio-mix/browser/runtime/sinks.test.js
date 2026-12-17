import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mediaElementSink, webAudioSink, midiCc7Sink, __resetSinkLogsForTests } from './sinks.js';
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
