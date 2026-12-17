// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __resetBindingsForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { gainFromLevel } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from '../audio/fitnessMixDeclaration.js';
import useMenuMusic from './useMenuMusic.js';

vi.mock('@/lib/logging/Logger.js', () => {
  const logger = { child: () => logger, debug() {}, info() {}, warn() {}, error() {} };
  return { default: () => logger };
});

const elements = [];
class FakeAudio extends EventTarget {
  constructor() { super(); this.src = ''; this.volume = 1; this.muted = false; this.paused = true; this.ended = false; elements.push(this); }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
  removeAttribute() { this.src = ''; }
}

// The slot on the air (the hook crossfades once on mount, so it may be either).
const playing = () => elements.find((el) => !el.paused);

let rev = 0;
const setMix = (background, extra = {}) => getMixStore().setView({
  deviceId: 'screen-a', revision: ++rev, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
  channels: { master: { level: 100, muted: false }, background: { level: background, muted: false }, ...extra },
});

describe('useMenuMusic on the audio mix', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    vi.stubGlobal('Audio', FakeAudio);
    elements.length = 0;
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    __resetBindingsForTests();
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    setMix(25);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('fades in to the Background level (today 0.03 → level 25, −30 dB) and follows the channel', () => {
    renderHook(() => useMenuMusic({ isActive: true, trackChangeKey: 1, trackUrls: ['/m/a.mp3'] }));
    expect(elements.every((el) => el.volume === 0 && !el.muted)).toBe(true); // fades start at 0, unmuted
    act(() => { vi.advanceTimersByTime(600); });
    const a = playing();
    expect(a.volume).toBeCloseTo(gainFromLevel(25), 6);
    expect(Math.abs(20 * Math.log10(a.volume / 0.03))).toBeLessThan(1);
    act(() => { setMix(50); });
    expect(a.volume).toBeCloseTo(gainFromLevel(50), 6);
  });

  it('a cue duck dips it and the duck lifts without a dial change', () => {
    renderHook(() => useMenuMusic({ isActive: true, trackChangeKey: 1, trackUrls: ['/m/a.mp3'] }));
    act(() => { vi.advanceTimersByTime(600); });
    const a = playing();
    let id;
    act(() => { id = getDuckManager().start({ factor: 0.2, durationMs: 1000 }); });
    expect(a.volume).toBeCloseTo(gainFromLevel(25) * 0.2, 6);
    act(() => getDuckManager().end(id));
    expect(a.volume).toBeCloseTo(gainFromLevel(25), 6);
  });

  it('a crossfade moves only the fade: the incoming slot ends at the channel level, the outgoing at 0', () => {
    const { rerender } = renderHook((p) => useMenuMusic(p), { initialProps: { isActive: true, trackChangeKey: 1, trackUrls: ['/m/a.mp3', '/m/b.mp3'] } });
    act(() => { vi.advanceTimersByTime(600); });
    const a = playing();
    rerender({ isActive: true, trackChangeKey: 2, trackUrls: ['/m/a.mp3', '/m/b.mp3'] });
    act(() => { vi.advanceTimersByTime(600); });
    const b = playing();
    expect(b).not.toBe(a);
    expect(b.volume).toBeCloseTo(gainFromLevel(25), 6);
    expect(a.volume).toBe(0);
    expect(a.paused).toBe(true);
  });
});
