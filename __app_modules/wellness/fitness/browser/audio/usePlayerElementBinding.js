/**
 * Bind the media element a shared Player renders into to an audio-mix asset.
 * The Player may swap its element (a new track, a recovery remount), so the
 * element is re-read on a short poll and the binding moves with it. The sink
 * is guarded: the Player's own per-track volume write is put back, so the
 * binding stays the one writer (hand the Player volume 1 all the same).
 */
import { useEffect, useRef } from 'react';
import { bindSource, guardedElementSink } from '../../../../../__capabilities/audio-mix/browser/public.js';

export function usePlayerElementBinding(playerRef, assetId, { contentSelectors = [], pollMs = 250 } = {}) {
  const selectorKey = contentSelectors.join('|');
  const boundRef = useRef({ el: null, unbind: null });
  useEffect(() => {
    if (!assetId) return undefined;
    const selectors = selectorKey ? selectorKey.split('|') : [];
    const release = () => {
      boundRef.current.unbind?.();
      boundRef.current = { el: null, unbind: null };
    };
    const sync = () => {
      const el = playerRef?.current?.getMediaElement?.() || null;
      if (el === boundRef.current.el) return;
      release();
      if (!el) return;
      boundRef.current = { el, unbind: bindSource(el, assetId, { contentSelectors: selectors, sink: guardedElementSink(el) }) };
    };
    sync();
    const id = setInterval(sync, pollMs);
    return () => { clearInterval(id); release(); };
  }, [playerRef, assetId, selectorKey, pollMs]);
}
