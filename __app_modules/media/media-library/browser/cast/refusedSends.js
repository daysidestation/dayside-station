// What a refused send can still offer, from the server's code.

// The same whichever screen it goes to: about the player or the game, not the screen.
const ANYWHERE = new Set(['PLAYER_UNKNOWN', 'PLAYER_NOT_YOURS', 'GAME_OWNED', 'BAD_START', 'CONTENT_NOT_FOUND', 'NO_COPY']);
// About this screen, or about play there now.
const HERE = new Set(['UNSUPPORTED', 'PLAY_TIME_NEEDED', 'NOT_ELIGIBLE', 'OUTSIDE_SCHEDULE', 'ROM_REFUSED', 'SAVE_UNREADABLE']);

/** The same send would get the same answer, so Retry is not offered. A code that is not known may be tried again. */
export const refusedForGood = (code) => typeof code === 'string' && (ANYWHERE.has(code) || HERE.has(code) || code.startsWith('SUPERVISION_'));

/** Another screen would refuse it as well. */
export const refusedAnywhere = (code) => ANYWHERE.has(code);
