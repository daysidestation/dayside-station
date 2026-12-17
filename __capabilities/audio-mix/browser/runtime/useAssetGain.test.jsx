import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAssetGain } from './useAssetGain.js';
import { getMixStore, __resetMixStoreForTests } from './mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from './ducks.js';
import { __resetBindingsForTests } from './bindSource.js';
import { normalizeMixDeclaration } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { gainFromLevel, gainFromTrimDb as gainFromDb } from '../../../../shared/contracts/audio-mix/levels.mjs';

let rev = 0;
const setGames = (level, extra = {}) => getMixStore().setView({
  deviceId: 'screen-a', revision: ++rev, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: { 'game:alpha': -2 },
  channels: { master: { level: 100, muted: false }, games: { level, muted: false } }, ...extra,
});

describe('useAssetGain', () => {
  beforeEach(() => {
    __resetMixStoreForTests(); __resetDuckManagerForTests(); __resetBindingsForTests();
    getMixStore().setDeclaration(normalizeMixDeclaration({ channels: ['games'], assets: { 'game:*': { channel: 'games', trim: -1 } } }));
    setGames(60);
  });

  it('is the resolved gain (channel × trim × content trim) from the first render, and follows the mix and ducks', () => {
    const { result } = renderHook(() => useAssetGain('game:alpha', { contentSelectors: ['game:alpha'] }));
    expect(result.current).toBeCloseTo(gainFromLevel(60) * gainFromDb(-3), 6);
    act(() => { setGames(80); });
    expect(result.current).toBeCloseTo(gainFromLevel(80) * gainFromDb(-3), 6);
    let id;
    act(() => { id = getDuckManager().start({ factor: 0.5, durationMs: 1000 }); });
    expect(result.current).toBeCloseTo(gainFromLevel(80) * gainFromDb(-3) * 0.5, 6);
    act(() => getDuckManager().end(id));
    expect(result.current).toBeCloseTo(gainFromLevel(80) * gainFromDb(-3), 6);
  });
});
