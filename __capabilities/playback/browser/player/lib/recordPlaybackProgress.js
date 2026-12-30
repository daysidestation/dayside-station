import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { isRestartFailure } from '../../../../../frontend/src/lib/backendAvailability.mjs';
import { signPhoneIn } from '../../../../../frontend/src/lib/phoneSignIn.js';
import { playbackLog } from './playbackLogger.js';

/** The last place of each title that was refused while the phone was not signed in. */
const kept = new Map();

/**
 * Dispatch a playback progress write without making the player wait for it. In the phone app a place refused for want
 * of a sign-in goes out once the same person is signed in again (for anybody else the page starts over), unless a
 * later place of that title was reported meanwhile.
 */
export async function recordPlaybackProgress(payload, { completion = false } = {}) {
  const { type, assetId, seconds, percent } = payload;
  kept.delete(assetId);
  try {
    try {
      await DaysideAPI('api/v1/play/log', payload);
    } catch (error) {
      const signedIn = error?.status === 401 ? signPhoneIn() : null;
      if (!signedIn) throw error;
      kept.set(assetId, payload);
      const back = await signedIn;
      if (kept.get(assetId) !== payload) return;
      kept.delete(assetId);
      if (!back) throw error;
      await DaysideAPI('api/v1/play/log', payload);
    }
  } catch (error) {
    if (isRestartFailure(error)) return; // logged once, by the shared episode
    playbackLog('play.log.failed', {
      type,
      assetId,
      seconds,
      percent,
      ...(completion ? { completion } : {}),
      message: error?.message || 'unknown',
    }, { level: 'warn' });
  }
}
