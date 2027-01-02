/**
 * gameStartGate — may this screen's player start a game. One answer for every place that asks: the invitation layers
 * (the office and the piano kiosk) before they offer Play, and PianoVisualizer before it runs a game. Those used to
 * each keep part of the rule, so an invitation offered Play to a player the piano then ended the game for.
 *
 * The rule, as the piano's games already keep it:
 *  - A game needs a signed-in player. Nobody picked, or the guest, plays no game: the launcher asks who is playing
 *    first, and the school check has no one to read (it stays loading for nobody, and locked for the guest).
 *  - An admin lock (`gameAccess`) is checked first and is not a lock: the games are not for this player.
 *  - Then the school check: unlocked, or not yet. An early pass opens a game only where the screen consumes it (the
 *    kiosk), not at the office.
 */
import { gamesDisabledFor } from './gameAccessPolicy.js';

export const NEEDS_PLAYER = 'Pick who is playing first';
export const GAMES_OFF = 'Games are off for this player';
export const SCHOOL_FIRST = 'Finish school first';
export const CANT_OPEN = 'Games can\u2019t open right now';

/**
 * The admin lock and the school check, for a player already known (or, in the piano, nobody: the school check has no
 * one to read and stays locked). PianoVisualizer runs games under this; `mayStartGame` adds the need for a player.
 */
export function gamesGate({ playerId, gameAccess, school, allowPass = false, configPending = false }) {
  if (configPending) return { allowed: false, checking: true, reason: null };
  if (gamesDisabledFor(gameAccess, playerId ?? null)) return { allowed: false, checking: false, reason: GAMES_OFF };
  if (school.status === 'loading') return { allowed: false, checking: true, reason: null };
  if (school.unlocked && (allowPass || school.via !== 'pass')) return { allowed: true, checking: false, reason: null };
  return { allowed: false, checking: false, reason: school.status === 'ready' ? SCHOOL_FIRST : CANT_OPEN };
}

/**
 * @param {{playerId?: string|null, gameAccess?: object|null, school: {status: string, unlocked: boolean, via?: string},
 *   allowPass?: boolean, configPending?: boolean}} input `school` is `useSchoolGameAccess`'s answer for `playerId`.
 * @returns {{allowed: boolean, checking: boolean, reason: string|null}} `checking`: no verdict yet (no Play, no reason).
 */
export function mayStartGame(input) {
  if (!input.playerId || input.playerId === 'guest') return { allowed: false, checking: false, reason: NEEDS_PLAYER };
  return gamesGate(input);
}

export default mayStartGame;
