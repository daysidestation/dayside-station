// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlayerElementBinding } from './usePlayerElementBinding.js';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { __resetDuckManagerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __resetBindingsForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { gainFromLevel } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from './fitnessMixDeclaration.js';

const setMusic = (level, revision) => act(() => getMixStore().setView({
  deviceId: 'screen-a', revision, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: { 'playlist:pl-1': -6 },
  channels: { master: { level: 100, muted: false }, music: { level, muted: false } },
}));

describe('usePlayerElementBinding', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetMixStoreForTests(); __resetDuckManagerForTests(); __resetBindingsForTests();
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    setMusic(90, 1);
  });
  afterEach(() => vi.useRealTimers());

  it('binds whatever element the Player has now, follows a new element per track, and keeps the Player from writing volume', () => {
    const a = document.createElement('audio');
    const playerRef = { current: { getMediaElement: () => a } };
    renderHook(() => usePlayerElementBinding(playerRef, 'playlist:pl-1', { contentSelectors: ['playlist:pl-1'] }));
    const want = gainFromLevel(90) * 10 ** (-6 / 20);
    expect(a.volume).toBeCloseTo(want, 4);
    a.volume = 0.6; a.dispatchEvent(new Event('volumechange'));
    expect(a.volume).toBeCloseTo(want, 4);

    const b = document.createElement('audio');
    playerRef.current.getMediaElement = () => b;
    act(() => { vi.advanceTimersByTime(300); });
    expect(b.volume).toBeCloseTo(want, 4);
    setMusic(50, 2);
    expect(b.volume).toBeCloseTo(gainFromLevel(50) * 10 ** (-6 / 20), 4);
    a.volume = 0.6; a.dispatchEvent(new Event('volumechange'));
    expect(a.volume).toBe(0.6); // the old element is let go
  });
});
