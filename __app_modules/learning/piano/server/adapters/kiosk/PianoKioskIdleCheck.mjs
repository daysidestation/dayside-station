/**
 * Is anyone using the piano kiosk right now? The same rule, and the same log-store
 * queries, as the ops script `piano-kiosk-idle.sh` that gates deploys and kiosk reloads:
 *
 *   (a) a game is on screen: `game.mount` in the last two hours with no `game.unmount`
 *       after it (someone staring at a board is still playing);
 *   (b) a child is at the piano: any human-driven kiosk event in the last five minutes.
 *
 * Timers that fire at an empty room (`perf.diagnostics`, `websocket.*`, the bridge's
 * heartbeats) are deliberately not signals. A store that cannot be read throws: the
 * caller must treat that as "not idle".
 */

/** Human-driven kiosk events, as the script lists them. */
export const PIANO_KIOSK_HUMAN_EVENTS = [
  'chess.move', 'chess.rejected', 'pickup', 'move-played', 'checkers.hint', 'checkers.move',
  'piano.history.flush', 'chord.identify', 'piano.exercise-observation', 'gate.presented',
  'gate.attempt', 'game.mount',
].map((event) => `"${event}"`).join(' OR ');

const WINDOW = '5m';
/** How long a mounted game with nothing happening still counts as being played. */
const GAME_MAX_AGE = '2h';
const APP = 'context.app:piano-kiosk';

/**
 * @param {{ queryLogs: (logsql: string) => Promise<Object[]> }} deps
 * @returns {() => Promise<{ gameOnScreen: boolean, childActive: boolean, gameMountedAt: string|null }>}
 */
export function createPianoKioskIdleCheck({ queryLogs } = {}) {
  if (typeof queryLogs !== 'function') throw new Error('createPianoKioskIdleCheck requires queryLogs');

  const lastSeen = async (event) => {
    const rows = await queryLogs(`_time:${GAME_MAX_AGE} AND ${APP} AND "${event}" | sort by (_time desc) | limit 1`);
    return rows[0]?._time ?? null;
  };

  return async function checkPianoKioskIdle() {
    const [mountedAt, unmountedAt, active] = await Promise.all([
      lastSeen('game.mount'),
      lastSeen('game.unmount'),
      queryLogs(`_time:${WINDOW} AND ${APP} AND (${PIANO_KIOSK_HUMAN_EVENTS}) | limit 1`),
    ]);
    const gameOnScreen = Boolean(mountedAt) && (!unmountedAt || Date.parse(mountedAt) > Date.parse(unmountedAt));
    return { gameOnScreen, childActive: active.length > 0, gameMountedAt: gameOnScreen ? mountedAt : null };
  };
}

export default createPianoKioskIdleCheck;
