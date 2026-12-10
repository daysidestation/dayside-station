import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { isRestartFailure } from '../../../../../frontend/src/lib/backendAvailability.mjs';
import { playbackLog } from './playbackLogger.js';

/** Dispatch a playback progress write without making the player wait for it. */
export async function recordPlaybackProgress(payload, { completion = false } = {}) {
  try {
    await DaysideAPI('api/v1/play/log', payload);
  } catch (error) {
    if (isRestartFailure(error)) return; // logged once, by the shared episode
    const { type, assetId, seconds, percent } = payload;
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
