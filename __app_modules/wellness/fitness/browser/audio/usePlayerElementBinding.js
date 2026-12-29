/**
 * Bind the media element a shared Player renders into to an audio-mix asset.
 * The Player may swap its element (a new track, a recovery remount). Hand the
 * Player the returned `onMediaRef` and a new element is bound the moment it
 * mounts, before it can play a frame; a short poll is the backstop for an
 * element that arrives another way. The sink is guarded: the Player's own
 * per-track volume write is put back, so the binding stays the one writer.
 * Hand the Player `startVolume` as its volume all the same (the mixed gain
 * when it mounted), so even its first write is the mix's level.
 * `trimSelector` names the content trim the channel's volume control moves
 * while this element is bound (audio mix useContentLevel).
 */
import { useCallback, useLayoutEffect, useRef } from 'react';
import { dbFromGain } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { bindSource, guardedElementSink, assetGain } from '../../../../../__capabilities/audio-mix/browser/public.js';

// The Player reads a volume of 0 as full (`play?.volume || 1`): a silent mix
// starts it at the quietest audible gain instead, and the binding mutes it.
const QUIETEST_START = 0.0001;

export function usePlayerElementBinding(playerRef, assetId, { contentSelectors = [], trimSelector = null, label = null, sourceGain = 1, pollMs = 250 } = {}) {
  const selectorKey = contentSelectors.join('|');
  const boundRef = useRef({ el: null, unbind: null });
  const bindingRef = useRef({ assetId, selectorKey, trimSelector, label, sourceGain });
  bindingRef.current = { assetId, selectorKey, trimSelector, label, sourceGain };

  // Read once per asset and authored gain (not per render): a changing value would hand the
  // Player a new play prop.
  const startRef = useRef(null);
  if (startRef.current == null || startRef.current.key !== `${assetId}|${selectorKey}|${sourceGain}`) {
    let g = sourceGain;
    try { g = assetId ? assetGain(assetId, { contentSelectors }) * sourceGain : sourceGain; } catch { /* keep the authored gain */ }
    startRef.current = { key: `${assetId}|${selectorKey}|${sourceGain}`, value: Number.isFinite(g) && g > 0 ? Math.min(1, g) : QUIETEST_START };
  }

  const bindElement = useCallback((el) => {
    const { assetId: id, selectorKey: key, trimSelector: trim, label: name, sourceGain: gain } = bindingRef.current;
    if (el === boundRef.current.el) return;
    boundRef.current.unbind?.();
    boundRef.current = { el: null, unbind: null };
    if (!el || !id) return;
    const selectors = key ? key.split('|') : [];
    boundRef.current = { el, unbind: bindSource(el, id, {
      contentSelectors: selectors, trimSelector: trim, label: name,
      sourceTrimDb: dbFromGain(gain), sink: guardedElementSink(el),
    }) };
  }, []);

  useLayoutEffect(() => {
    // Preserve a ref-only element across changes in the asset or authored gain.
    const current = boundRef.current.el;
    boundRef.current.unbind?.();
    boundRef.current = { el: null, unbind: null };
    if (!assetId) return undefined;
    if (current) bindElement(current);
    const sync = () => {
      const el = playerRef?.current?.getMediaElement?.() || null;
      // No element from the Player: keep one onMediaRef bound unless it has
      // left the page.
      if (!el && boundRef.current.el && boundRef.current.el.isConnected !== false) return;
      bindElement(el);
    };
    sync();
    const id = setInterval(sync, pollMs);
    return () => clearInterval(id);
  }, [playerRef, assetId, selectorKey, trimSelector, label, sourceGain, pollMs, bindElement]);

  useLayoutEffect(() => () => {
    boundRef.current.unbind?.();
    boundRef.current = { el: null, unbind: null };
  }, []);

  // The Player calls this with each element it mounts (and null on unmount).
  const onMediaRef = useCallback((el) => { if (el) bindElement(el); }, [bindElement]);

  return { onMediaRef, startVolume: startRef.current.value };
}
