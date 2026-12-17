// @vitest-environment dayside-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// The fitness video's gain is the audio mix's: the amplifier builds the
// MediaElementSource → GainNode graph and binds the gain node to the video's
// asset (plex:<id>, with plex:<id> / plex:show:<show> content trims). Nothing
// here learns or stores a level any more.

import { useMediaAmplifier } from './useMediaAmplifier.js';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __resetBindingsForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { __resetSinkLogsForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/sinks.js';
import { __setMixLoggerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js';
import { gainFromLevel, gainFromTrimDb } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from '../audio/fitnessMixDeclaration.js';

let contexts = [];
class FakeParam {
  constructor() { this.value = 1; }
  setTargetAtTime(v) { this.value = v; }
  cancelScheduledValues() {}
  setValueAtTime(v) { this.value = v; }
  linearRampToValueAtTime(v) { this.value = v; }
}
class FakeContext {
  constructor() {
    this.state = 'running'; this.currentTime = 0; this.destination = {};
    this.close = vi.fn(); this.resume = vi.fn();
    contexts.push(this);
  }
  createMediaElementSource(el) { this.source = { mediaElement: el, connect: vi.fn(), disconnect: vi.fn() }; return this.source; }
  createGain() { this.gainNode = { gain: new FakeParam(), context: this, connect: vi.fn(), disconnect: vi.fn() }; return this.gainNode; }
}

let rev = 0;
const setMix = ({ video = 90, master = 100, trims = {} } = {}) => act(() => {
  getMixStore().setView({
    deviceId: 'screen-a', revision: ++rev, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: trims,
    channels: { master: { level: master, muted: false }, video: { level: video, muted: false } },
  });
});
const gainOf = () => contexts.at(-1).gainNode.gain.value;
const opts = { assetId: 'plex:334', contentSelectors: ['plex:334', 'plex:show:111'] };
const PLEX_TRIM = gainFromTrimDb(-4.9);

describe('useMediaAmplifier — the video gain node is bound to the mix', () => {
  let warn;
  beforeEach(() => {
    contexts = []; rev = 0;
    __resetMixStoreForTests(); __resetDuckManagerForTests(); __resetBindingsForTests(); __resetSinkLogsForTests();
    warn = vi.fn();
    __setMixLoggerForTests({ debug() {}, info() {}, warn, error() {} });
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    window.AudioContext = FakeContext;
    localStorage.clear();
  });
  afterEach(() => { delete window.AudioContext; });

  it('gain = master × video × asset trim × show trim; a Video step moves only the gain and writes no localStorage', () => {
    setMix({ trims: { 'plex:show:111': -4 } });
    const el = document.createElement('video');
    renderHook(() => useMediaAmplifier(el, opts));
    expect(gainOf()).toBeCloseTo(gainFromLevel(90) * PLEX_TRIM * gainFromTrimDb(-4), 4);
    expect(el.volume).toBe(1);
    setMix({ video: 80, trims: { 'plex:show:111': -4 } });
    expect(gainOf()).toBeCloseTo(gainFromLevel(80) * PLEX_TRIM * gainFromTrimDb(-4), 4);
    expect(el.volume).toBe(1);
    expect(localStorage.length).toBe(0);
  });

  it('a hand-off trim (sourceTrimDb) lowers this video only; a later video plays at the Video level', () => {
    setMix({});
    const el = document.createElement('video');
    const { rerender } = renderHook(({ o }) => useMediaAmplifier(el, o), { initialProps: { o: { ...opts, sourceTrimDb: -8 } } });
    expect(gainOf()).toBeCloseTo(gainFromLevel(90) * PLEX_TRIM * gainFromTrimDb(-8), 4);
    rerender({ o: opts });
    expect(gainOf()).toBeCloseTo(gainFromLevel(90) * PLEX_TRIM, 4);
  });

  it('a governance duck dips it, and a Video step during the duck does not lift it', () => {
    setMix();
    const el = document.createElement('video');
    renderHook(() => useMediaAmplifier(el, opts));
    let id;
    act(() => { id = getDuckManager().start({ factor: 0.2, durationMs: 2000 }); });
    expect(gainOf()).toBeCloseTo(gainFromLevel(90) * PLEX_TRIM * 0.2, 4);
    setMix({ video: 100 });
    expect(gainOf()).toBeCloseTo(PLEX_TRIM * 0.2, 4);
    act(() => getDuckManager().end(id));
    expect(gainOf()).toBeCloseTo(PLEX_TRIM, 4);
  });

  it('a content trim of +6 reaches the gain node unclamped', () => {
    setMix({ video: 100, trims: { 'plex:334': 10.9 } });
    const el = document.createElement('video');
    renderHook(() => useMediaAmplifier(el, opts));
    expect(gainOf()).toBeCloseTo(1.995, 2);
    expect(warn).not.toHaveBeenCalled();
  });

  it('without WebAudio the element carries the gain: clamped to 1, logged once, and a Player write is put back', () => {
    delete window.AudioContext;
    setMix({ video: 100, trims: { 'plex:334': 10.9 } });
    const el = document.createElement('video');
    renderHook(() => useMediaAmplifier(el, opts));
    expect(el.volume).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe('audio-mix.trim-clamped');
    setMix({ video: 50 });
    const bound = el.volume;
    expect(bound).toBeCloseTo(gainFromLevel(50) * PLEX_TRIM, 4);
    el.volume = 0.9; // the shared Player's per-item volume write
    el.dispatchEvent(new Event('volumechange'));
    expect(el.volume).toBeCloseTo(bound, 6);
  });

  it('tears the graph down and unbinds on unmount', () => {
    setMix();
    const el = document.createElement('video');
    const { unmount } = renderHook(() => useMediaAmplifier(el, opts));
    const ctx = contexts.at(-1);
    unmount();
    expect(ctx.close).toHaveBeenCalled();
    const before = ctx.gainNode.gain.value;
    setMix({ video: 10 });
    expect(ctx.gainNode.gain.value).toBe(before);
  });
});
