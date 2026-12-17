// @vitest-environment dayside-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { playSound, CYCLE_SFX_ASSET } from "./playSound.js";
import { getMixStore, __resetMixStoreForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { __resetDuckManagerForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __resetBindingsForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { gainFromLevel } from '../../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from '../../audio/fitnessMixDeclaration.js';

afterEach(() => { vi.unstubAllGlobals(); });

describe('playSound', () => {
  it('is silent (no-op) when the url is null/empty/undefined', () => {
    expect(playSound(null)).toBe(false);
    expect(playSound('')).toBe(false);
    expect(playSound(undefined)).toBe(false);
  });

  it('attempts playback for a configured url and never throws', () => {
    expect(() => playSound('beep.mp3')).not.toThrow();
    expect(playSound('beep.mp3')).toBe(true);
  });

  it("a one-shot takes the race's own imported trim (game:cycle-game), as the race music does", () => {
    __resetMixStoreForTests(); __resetDuckManagerForTests(); __resetBindingsForTests();
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    getMixStore().setView({ deviceId: 's', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: { 'game:cycle-game': -6 },
      channels: { master: { level: 100, muted: false }, games: { level: 60, muted: false } } });
    const made = [];
    class FakeAudio extends EventTarget {
      constructor(src) { super(); this.src = src; this.volume = 1; this.muted = false; made.push(this); }
      play() { return Promise.resolve(); }
      pause() {}
    }
    vi.stubGlobal('Audio', FakeAudio);
    playSound('go.mp3');
    expect(made[0].volume).toBeCloseTo(gainFromLevel(60) * 10 ** (-6 / 20), 4);
  });

  it('a one-shot plays through the mix on the Games channel at the game output (game:* trim 0, not the music trim)', () => {
    __resetMixStoreForTests(); __resetDuckManagerForTests(); __resetBindingsForTests();
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    getMixStore().setView({ deviceId: 's', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
      channels: { master: { level: 100, muted: false }, games: { level: 60, muted: false } } });
    const made = [];
    class FakeAudio extends EventTarget {
      constructor(src) { super(); this.src = src; this.volume = 1; this.muted = false; made.push(this); }
      play() { return Promise.resolve(); }
      pause() {}
    }
    vi.stubGlobal('Audio', FakeAudio);
    expect(CYCLE_SFX_ASSET).toBe('game:cycle.sfx');
    expect(playSound('go.mp3')).toBe(true);
    expect(made).toHaveLength(1);
    expect(made[0].volume).toBeCloseTo(gainFromLevel(60), 4);
  });

  it('returns false when no Audio constructor is available', () => {
    vi.stubGlobal('Audio', undefined);
    expect(playSound('x.mp3')).toBe(false);
  });
});
