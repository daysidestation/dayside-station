import { PLAYBACK_QUALITY_KEYS } from '@shared-contracts/media/playbackQuality.mjs';
// frontend/src/modules/Media/lib/urlParams.js
// The parameters that start or shape a play in an address. Which page it is, is in its path (lib/routes.js).

export const PLAYBACK_PARAM_KEYS = ['play', 'queue', 'shuffle', 'shader', 'volume', ...PLAYBACK_QUALITY_KEYS, 'maxVideoResolution'];

/** A query without the parameters of a play. */
export function playbackParamsRemoved(search) {
  const kept = String(search ?? '').replace(/^\?/, '').split('&').filter((pair) => pair && !PLAYBACK_PARAM_KEYS.includes(pair.split('=')[0]));
  return kept.length ? `?${kept.join('&')}` : '';
}

/** Extract only the playback deep-link params from a search string. */
export function readPlaybackParams(search) {
  const sp = new URLSearchParams(search || '');
  const out = {};
  for (const key of PLAYBACK_PARAM_KEYS) {
    const v = sp.get(key);
    if (v != null) out[key] = v;
  }
  return out;
}
