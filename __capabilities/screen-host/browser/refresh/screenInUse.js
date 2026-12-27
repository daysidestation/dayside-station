import { entries } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { getPlayerSessionRegistry } from '../../../playback/browser/sessions.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';

/** Nobody has touched the screen for this long. */
export const QUIET_MS = 5 * 60_000;
/** What a screen shows with nobody there. Any other activity, a new kind included, is somebody using it. */
const PASSIVE = new Set(['scene.display', 'art.display', 'navigation.browse', 'supervision.session']);
const PASSIVE_APPS = new Set(['screen', 'screensaver']);

/** A stopped player stays up, black and empty, ready to start again. Nobody is using it. */
const holdsNothing = ({ player, queueController }) => {
  try { return queueController?.getCurrentItem?.() === null && !['playing', 'paused', 'buffering', 'loading'].includes(player?.getState?.()); }
  catch { return false; }
};
/** Every player on the screen is one that was stopped; none at all is no answer. */
const onlyStopped = (players = getPlayerSessionRegistry().getMounted()) => {
  const all = Array.from(players ?? []);
  return all.length > 0 && all.every(holdsNothing);
};

/**
 * Why this screen must not be reloaded now, or null.
 *
 * @param {object} state
 * @param {number} state.lastTouch when somebody last pressed or touched something
 * @param {string|null} [state.home] the app that is this page, when it is one: open is how it rests
 * @param {string|null} [state.busy] a reason only the page itself knows. `open`: something covers the page, which a
 *   player that was stopped does too
 */
export function screenInUse({ lastTouch, home = null, busy = null, now = Date.now(),
  activities = Array.from(entries.values(), ({ value }) => value),
  players = getPlayerSessionRegistry().getMounted(), held = wsService.autoReloadSuppressed }) {
  if (busy && !(busy === 'open' && onlyStopped(players))) return busy;
  for (const { schema, payload } of activities) {
    if (schema === 'app.running') {
      if (!PASSIVE_APPS.has(payload?.appId) && payload?.appId !== home) return `app:${payload?.appId ?? 'unnamed'}`;
    } else if (!PASSIVE.has(schema)) return schema;
  }
  // Playing and paused alike: a document or a paused film never plays, and is still open.
  if (Array.from(players ?? []).length > 0 && !onlyStopped(players)) return 'player';
  // The holds that keep the page through a lost connection keep it here too.
  if (held) return 'held';
  return now - lastTouch < QUIET_MS ? 'touched' : null;
}
