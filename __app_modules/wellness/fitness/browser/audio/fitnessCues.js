/**
 * Fitness cues through the audio mix. Every one-shot sound the fitness app
 * makes goes through here: the mix decides its loudness and its duck from the
 * asset id (fitnessMixDeclaration / config `audio.mix`); callers never pass a
 * volume.
 */
import { DaysideMediaPath } from '@/lib/api.mjs';
import { playCue } from '../../../../../__capabilities/audio-mix/browser/public.js';

/** A media-relative sound path (`fitness/ux/ring.mp3`) as a playable URL. */
export const cueSrc = (sound) => DaysideMediaPath(`/media/${sound}`);

// element -> the cue on it that a one-shot must not cut off
const held = new WeakMap();
/** The asset id a one-shot must yield to on this element, or null. */
export const cueHolding = (element) => held.get(element)?.assetId ?? null;

/**
 * Play one cue. `element` reuses a gesture-primed element (a kiosk may refuse
 * a fresh one); `onDone(reason)` fires once, `'ended'` or `'stopped'`.
 * Unless it is a `oneShot`, the cue holds its element from now until it is over.
 * @returns {Promise<{ended: boolean}>|null} null when there is no sound
 */
export function playFitnessCue(assetId, { sound, element = null, signal, onDone, oneShot = false } = {}) {
  if (!sound) {
    if (typeof onDone === 'function') onDone('no_sound');
    return null;
  }
  const hold = { assetId };
  if (element && !oneShot) held.set(element, hold);
  // playCue never rejects; a throw (an element the mix cannot bind) is still
  // turned into a stopped cue so a caller holding UI for it never hangs.
  const done = playCue(assetId, { src: cueSrc(sound), element, signal }).catch(() => ({ ended: false }));
  done.then(() => { if (element && held.get(element) === hold) held.delete(element); });
  if (typeof onDone === 'function') done.then(({ ended }) => onDone(ended ? 'ended' : 'stopped'));
  return done;
}
