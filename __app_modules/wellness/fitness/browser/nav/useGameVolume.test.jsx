// @vitest-environment dayside-dom
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// A fitness game's sound is the audio mix's Games channel; its own level is
// a content trim (game:<id>) the household sets, never learned here.
const calls = vi.hoisted(() => []);
vi.mock('../../../../../__capabilities/audio-mix/browser/public.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    useAudioChannel: (channel) => {
      const c = real.useAudioChannel(channel);
      return { ...c, set: (...a) => calls.push(['set', channel, ...a]), toggleMute: (...a) => calls.push(['toggleMute', channel, ...a]) };
    },
  };
});

import { useGameVolume } from './useGameVolume.js';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { gainFromLevel, gainFromTrimDb } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from '../audio/fitnessMixDeclaration.js';

let rev = 0;
const setMix = (games, { muted = false, video = 10, trims = {} } = {}) => act(() => getMixStore().setView({
  deviceId: 'screen-a', revision: ++rev, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: trims,
  channels: { master: { level: 100, muted: false }, video: { level: video, muted: false }, games: { level: games, muted } },
}));

describe('useGameVolume', () => {
  beforeEach(() => {
    calls.length = 0; rev = 0;
    __resetMixStoreForTests(); __resetDuckManagerForTests();
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    localStorage.clear();
  });

  it('output is the Games channel × the game trim, whatever the video level; games 60 is the old default (−16 dB)', () => {
    setMix(60, { video: 10 });
    const { result } = renderHook(() => useGameVolume('skyline-glider'));
    expect(result.current.level).toBe(60);
    expect(result.current.output).toBeCloseTo(0.1585, 3);
    setMix(60, { trims: { 'game:skyline-glider': -6 } });
    expect(result.current.output).toBeCloseTo(gainFromLevel(60) * gainFromTrimDb(-6), 4);
  });

  it('a cue duck dips the output; mute silences it', () => {
    setMix(80);
    const { result } = renderHook(() => useGameVolume('cycle-game'));
    let id;
    act(() => { id = getDuckManager().start({ factor: 0.2, durationMs: 1000 }); });
    expect(result.current.output).toBeCloseTo(gainFromLevel(80) * 0.2, 4);
    act(() => getDuckManager().end(id));
    setMix(80, { muted: true });
    expect(result.current.muted).toBe(true);
    expect(result.current.output).toBe(0);
  });

  it('setLevel and toggleMute move the Games channel (nothing stored on the device)', () => {
    setMix(60);
    const { result } = renderHook(() => useGameVolume('cycle-game'));
    act(() => result.current.setLevel(85));
    act(() => result.current.toggleMute());
    expect(calls).toEqual([['set', 'games', 85], ['toggleMute', 'games']]);
    expect(localStorage.length).toBe(0);
  });

  it('choosing a level while muted unmutes', () => {
    setMix(60, { muted: true });
    const { result } = renderHook(() => useGameVolume('cycle-game'));
    act(() => result.current.setLevel(40));
    expect(calls).toEqual([['set', 'games', 40], ['toggleMute', 'games']]);
  });
});
