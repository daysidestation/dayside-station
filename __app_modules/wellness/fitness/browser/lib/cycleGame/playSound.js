import { playCue } from '../../../../../../__capabilities/audio-mix/browser/public.js';

/**
 * The cycle game's one-shot effects. They play through the audio mix on the
 * Games channel (`game:cycle.sfx` resolves to `game:*`: the game output,
 * not the race music's own asset trim) and take the race's content trim
 * (`game:cycle-game`, the level the old race stored and the importer moved),
 * so Master, Games and the household's trims set their loudness; nothing
 * here writes a volume.
 */
export const CYCLE_SFX_ASSET = 'game:cycle.sfx';
/** The race's content trim: the per-game level (useGameVolume('cycle-game')). */
export const CYCLE_CONTENT_SELECTORS = Object.freeze(['game:cycle-game']);

/**
 * Play a sound effect by URL. No-op (silent) when the URL is null/empty so
 * unconfigured sounds simply don't play — config drives whether a sound exists.
 * Never throws (browser autoplay policies can reject playback).
 *
 * @param {string|null|undefined} url
 * @returns {boolean} true if playback was attempted
 */
export function playSound(url, { asset = CYCLE_SFX_ASSET } = {}) {
  if (!url || typeof url !== 'string') return false;
  if (typeof Audio === 'undefined') return false;
  try {
    playCue(asset, { src: url, contentSelectors: CYCLE_CONTENT_SELECTORS }).catch(() => {});
  } catch {
    return false;
  }
  return true;
}

export default playSound;
