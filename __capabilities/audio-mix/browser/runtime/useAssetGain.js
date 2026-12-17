/**
 * The live gain of one asset (master × channel × trim × content trim × duck
 * × fade), for a renderer that drives its own engine's volume (a WebAudio
 * graph it builds itself, an emulator's volume call). It reads the mix; it
 * never writes it.
 */
import { useSyncExternalStore, useCallback, useEffect } from 'react';
import { getMixStore } from './mixStore.js';
import { getDuckManager } from './ducks.js';
import { assetGain, registerSource } from './bindSource.js';

export function useAssetGain(assetId, { contentSelectors = [] } = {}) {
  const key = contentSelectors.join('|');
  const subscribe = useCallback((fn) => {
    const offs = [getMixStore().subscribe(fn), getDuckManager().subscribe(fn)];
    return () => offs.forEach((off) => off());
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const read = useCallback(() => assetGain(assetId, { contentSelectors }), [assetId, key]);
  // Its renderer sounds this asset while mounted (the compact mixer lists its channel).
  useEffect(() => (assetId ? registerSource(assetId) : undefined), [assetId]);
  return useSyncExternalStore(subscribe, read, read);
}
