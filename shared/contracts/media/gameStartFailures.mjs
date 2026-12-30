/**
 * Why a game did not start on a screen, in words.
 *
 * The page reports the code and nothing else, so no page can put its own text on another person's phone. The screen
 * shows the same words.
 */
const FAILURES = Object.freeze({
  NO_COPY: Object.freeze({ title: 'This game is not on this server', detail: 'It may have been moved or taken out of the games folder.' }),
  ROM_REFUSED: Object.freeze({ title: 'This screen is not allowed to open this game', detail: 'Sign in on the screen, or send the game to a household screen.' }),
  SAVE_UNREADABLE: Object.freeze({ title: 'The saved game could not be read', detail: 'It was left as it is. The arcade can go back to an earlier copy, or send the game again from the beginning.' }),
  CORE_FAILED: Object.freeze({ title: 'The game did not start', detail: 'Try again. If it happens again, restart the screen.' }),
});

/** @returns {{ title: string, detail: string }|null} null for a code that is not on the list */
export const gameStartFailure = (code) => (typeof code === 'string' && Object.hasOwn(FAILURES, code) ? FAILURES[code] : null);
