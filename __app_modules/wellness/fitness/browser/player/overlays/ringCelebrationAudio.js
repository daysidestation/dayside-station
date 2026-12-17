import { playFitnessCue } from '../../audio/fitnessCues.js';
import getLogger from '@/lib/logging/Logger.js';

let audio = null;
let unlocked = false;
let loggerInstance = null;
const logger = () => (loggerInstance ||= getLogger().child({ component: 'ring-celebration-audio' }));

function element() {
  if (!audio && typeof Audio !== 'undefined') audio = new Audio();
  return audio;
}

/**
 * Dedicated celebration sound (ring, fire, coin, gem). It intentionally does
 * not use the governance cue element: a reward should never cut off, or be cut
 * off by, a lock cue. Loudness and duck come from the audio mix's `asset`
 * (config `audio.mix`); nothing here writes a volume.
 */
export function playRingCelebrationCue({ sound, asset = 'ring_celebration' } = {}) {
  if (!sound) return false;
  const el = element();
  if (!el) return false;
  try {
    playFitnessCue(asset, { sound, element: el });
    logger().info('fitness.ring_cue.play', { sound, asset, unlocked });
    return true;
  } catch (err) {
    logger().warn('fitness.ring_cue.threw', { sound, message: err?.message ?? null });
    return false;
  }
}

/** Prime the dedicated element from an actual gesture for Firefox kiosk autoplay. */
export function installRingCelebrationAudioUnlock(target = typeof window !== 'undefined' ? window : null) {
  if (!target || unlocked) return () => {};
  const events = ['pointerdown', 'touchstart', 'keydown', 'click'];
  const onGesture = () => {
    const el = element();
    if (!el) return;
    try {
      el.muted = true;
      const result = el.play();
      el.pause();
      el.currentTime = 0;
      el.muted = false;
      unlocked = true;
      events.forEach((name) => target.removeEventListener(name, onGesture));
      if (result?.catch) result.catch(() => {
        // The optimistic gesture prime can still be rejected asynchronously.
        // Re-arm so a later genuine tap gets another chance instead of leaving
        // this kiosk silent for the rest of the session.
        unlocked = false;
        events.forEach((name) => target.addEventListener(name, onGesture, { passive: true }));
      });
    } catch (_) { /* retry on the next gesture */ }
  };
  events.forEach((name) => target.addEventListener(name, onGesture, { passive: true }));
  return () => events.forEach((name) => target.removeEventListener(name, onGesture));
}

export function __resetRingCelebrationAudioForTest() { audio = null; unlocked = false; loggerInstance = null; }
