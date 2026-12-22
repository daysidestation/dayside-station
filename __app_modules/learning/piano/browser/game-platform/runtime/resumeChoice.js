/**
 * WHERE A RESUMABLE PIANO GAME PICKS UP FROM — one rule for every game that
 * keeps an unfinished board (chess first, 2048 since 2026-12-10).
 *
 * The server is the source of truth for an unfinished game; the tablet's own
 * checkpoint (localStorage) is a fast path and the fallback when the server
 * cannot be asked. The server keeps games by `resumeSlot.mjs`
 * (`games/chess/portable/`), inside its resume window (`resume_max_days`,
 * default 3).
 */

/**
 * How long the LOCAL checkpoint stays the first choice after its last move.
 *
 * The saved session is a reload's safety net — the tablet reloads itself many
 * times a day — not a save slot. It lives in ONE screen's localStorage, so a
 * game left on the office display waits there, invisible from the tablet,
 * until the same player next opens the game on that screen. On 2026-09-27 that
 * was a month: a child who had just left a game on the tablet was handed a
 * different, 30-day-old board, already filed as abandoned, with 739 hours on
 * the clock. Six hours covers an afternoon away; it does not cover tomorrow.
 */
export const RESUME_MAX_IDLE_MS = 6 * 60 * 60 * 1000;

/** How long a launch waits for the server's answer before going on without it. */
export const SERVER_ASK_TIMEOUT_MS = 3000;

/**
 * How long a move waits before the server's copy of the game is refreshed.
 * Coalesces a burst of moves into one request; the server write is idempotent
 * by game id, so a repeat is free. Page-hide and unmount flush what is pending.
 */
export const PROGRESS_DEBOUNCE_MS = 1500;

/**
 * Ask the server for this player's unfinished game, bounded.
 *
 * @param {(userId: string) => Promise<object|null>} fetchResumable resolves the
 *   body (`{ game, window_days }`) or null when it could not ask.
 * @returns {Promise<{ outcome: 'answered', body } | { outcome: 'error' } | { outcome: 'timeout' }>}
 */
export function askResumeServer(fetchResumable, userId, timeoutMs = SERVER_ASK_TIMEOUT_MS) {
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve({ outcome: 'timeout' }), timeoutMs); });
  const ask = Promise.resolve().then(() => fetchResumable(userId))
    .then((body) => (body ? { outcome: 'answered', body } : { outcome: 'error' }))
    .catch(() => ({ outcome: 'error' }));
  return Promise.race([ask, deadline]).finally(() => clearTimeout(timer));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Where a launch picks its game up from.
 *
 * `local`  — the tablet's own checkpoint: `{ present, unreadable, finished, idleMs, maxIdleMs }`,
 *            and once there is a server game to hold it against: `continuesServer`,
 *            whether it is that game, no less far along, and (chess)
 *            `aheadOfServer`, whether it is that game and further along.
 * `server` — what the server said: `null` when it could not be asked (or its
 *            copy would not replay), `{ game: null, window_days }` when it
 *            CONFIRMED there is none, `{ game, window_days }` when there is one.
 *
 * THE RULE THAT CAUSED THE 2026-10-09 LOSS, INVERTED: the idle limit used to
 * discard the only copy of a game. Now it may only set the LOCAL copy aside,
 * and only for a server copy that is confirmed to exist. Otherwise the local
 * checkpoint is kept — unless the server has confirmed the game is older than
 * its whole resume window, which is the 2026-09-27 month-old-board case.
 *
 * @returns {{ source: 'local'|'server'|'new', discardLocal: string|null, keptStale?: string }}
 */
export function chooseResumeSource({ local, server }) {
  const hasServerGame = Boolean(server?.game);
  const localPresent = Boolean(local?.present);
  // THE SAME GAME, FURTHER ALONG HERE, is what the player last saw. Neither a
  // pin nor a night away makes the server's older copy of it the better one.
  if (localPresent && !local.unreadable && !local.finished && hasServerGame && local.aheadOfServer) {
    return { source: 'local', discardLocal: null };
  }
  if (hasServerGame && server.game.pinned && !(localPresent && local.finished && local.aheadOfServer)) {
    return { source: 'server', discardLocal: localPresent ? 'pinned-server-game' : null };
  }
  if (localPresent && local.unreadable) {
    return hasServerGame
      ? { source: 'server', discardLocal: 'unreadable' }
      : { source: 'new', discardLocal: 'unreadable' };
  }
  // A game finished here that the server still has open is one whose ending
  // never arrived: it is over, and its old copy must not be played again.
  if (localPresent && local.finished) {
    return hasServerGame && !local.continuesServer
      ? { source: 'server', discardLocal: 'finished' }
      : { source: 'new', discardLocal: 'finished' };
  }
  const stale = localPresent && Number.isFinite(local.idleMs) && local.idleMs > local.maxIdleMs;
  // A LOCAL CHECKPOINT BEATS AN OPEN SERVER GAME ONLY IF IT CONTINUES IT (the
  // server game's moves are a prefix of the local ones). 2026-10-09: a tablet's
  // fresh-but-unrelated checkpoint outranked the game the owner had restored.
  // The local game is not deleted; it stays on the server as its own entry.
  if (localPresent && !stale && hasServerGame && local.continuesServer === false) {
    return { source: 'server', discardLocal: 'diverges-from-server-game' };
  }
  if (localPresent && !stale) return { source: 'local', discardLocal: null };
  if (hasServerGame) return { source: 'server', discardLocal: stale ? 'stale-server-copy-exists' : null };
  if (stale) {
    const windowDays = Number(server?.window_days);
    if (server && Number.isFinite(windowDays) && local.idleMs > windowDays * DAY_MS) {
      return { source: 'new', discardLocal: 'beyond-resume-window' };
    }
    return {
      source: 'local',
      discardLocal: null,
      keptStale: server ? 'no-server-copy' : 'server-unreachable',
    };
  }
  return { source: 'new', discardLocal: null };
}

export default { RESUME_MAX_IDLE_MS, SERVER_ASK_TIMEOUT_MS, PROGRESS_DEBOUNCE_MS, askResumeServer, chooseResumeSource };
