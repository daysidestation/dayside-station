// What a refused send can still offer, from the server's code.

// The same whichever screen it goes to: about the player or the game, not the screen.
const ANYWHERE = new Set(['PLAYER_UNKNOWN', 'PLAYER_NOT_YOURS', 'GAME_OWNED', 'BAD_START', 'CONTENT_NOT_FOUND', 'NO_COPY']);

/**
 * The same send would get the same answer, so Retry is not offered: somebody else's game, or a thing this screen
 * cannot do. Everything else can change: time is earned, somebody signs in or approves, the hours begin.
 */
export const refusedForGood = (code) => ANYWHERE.has(code) || code === 'UNSUPPORTED';

/** Another screen would refuse it as well. */
export const refusedAnywhere = (code) => ANYWHERE.has(code);
