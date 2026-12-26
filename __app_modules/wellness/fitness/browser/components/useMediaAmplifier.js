/**
 * The fitness video's output stage. It builds MediaElementSource → GainNode
 * and binds the gain node to the video's asset in the audio mix, so the
 * gain is master × video × trim × content trim × duck, and may exceed 1
 * (the Boost buttons set a positive content trim, up to +20 dB = 10x). The element's
 * own volume stays at 1 (the Player is handed volume 1).
 *
 * Without WebAudio the element itself is the sink, guarded so the Player's
 * per-item volume write cannot take it back; a positive trim then clamps at
 * 1 and is logged once (audio-mix.trim-clamped).
 */
import { useEffect } from 'react';
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { bindSource, guardedElementSink } from "../../../../../__capabilities/audio-mix/browser/public.js";

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'media-amplifier' });
  return _logger;
}

const amplifiers = new WeakMap();

const cleanupAmplifier = (element) => {
  const amp = element ? amplifiers.get(element) : null;
  if (!amp) return;
  for (const [name, fn] of [['source', () => amp.source?.disconnect?.()], ['gain', () => amp.gainNode?.disconnect?.()], ['context', () => amp.context?.close?.()]]) {
    try { fn(); } catch (e) { logger().warn('media_amplifier.cleanup_failed', { part: name, error: e.message }); }
  }
  amplifiers.delete(element);
};

const buildAmplifier = (element) => {
  const Context = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
  if (!Context) return null;
  const context = new Context();
  let source;
  try {
    source = context.createMediaElementSource(element);
  } catch (e) {
    logger().error('media_amplifier.create_source_failed', { error: e.message });
    try { context.close(); } catch { /* ignore */ }
    return null;
  }
  const gainNode = context.createGain();
  source.connect(gainNode);
  gainNode.connect(context.destination);
  const amp = { context, source, gainNode };
  amplifiers.set(element, amp);
  return amp;
};

/**
 * @param {HTMLMediaElement|null} mediaElement
 * @param {{assetId: string, contentSelectors?: string[], sourceTrimDb?: number, trimSelector?: string|null}} opts
 *   sourceTrimDb: this video's own trim (a hand-off's one-video level, audio/handoffLevel.js)
 *   trimSelector: the content trim the in-player volume control moves (audio/videoAsset.js)
 *   label: the content's name for the volume controls
 */
export const useMediaAmplifier = (mediaElement, { assetId = 'plex:unknown', contentSelectors = [], sourceTrimDb = 0, trimSelector = null, label = null } = {}) => {
  const selectorKey = contentSelectors.join('|');
  useEffect(() => {
    if (!mediaElement) return undefined;
    const existing = amplifiers.get(mediaElement);
    if (existing && existing.source?.mediaElement && existing.source.mediaElement !== mediaElement) cleanupAmplifier(mediaElement);
    const amp = amplifiers.get(mediaElement) || buildAmplifier(mediaElement);

    const selectors = selectorKey ? selectorKey.split('|') : [];
    const unbind = amp
      ? bindSource(amp.gainNode, assetId, { contentSelectors: selectors, sourceTrimDb, trimSelector, label })
      : bindSource(mediaElement, assetId, { contentSelectors: selectors, sourceTrimDb, trimSelector, label, sink: guardedElementSink(mediaElement) });
    logger().debug('media_amplifier.bound', { assetId, selectors, sourceTrimDb, trimSelector, mode: amp ? 'web-audio' : 'element' });

    // Browsers start a context suspended until a gesture; play is one.
    const handlePlay = () => { if (amp?.context.state === 'suspended') amp.context.resume(); };
    mediaElement.addEventListener('play', handlePlay);
    return () => {
      mediaElement.removeEventListener('play', handlePlay);
      unbind();
    };
  }, [mediaElement, assetId, selectorKey, sourceTrimDb, trimSelector, label]);

  // The graph lives as long as the element (a MediaElementSource can be made
  // once per element), so it is torn down only when the element goes.
  useEffect(() => () => cleanupAmplifier(mediaElement), [mediaElement]);
};
