/**
 * What every screen and the server agree on for two-screen piano games.
 * Title-agnostic: chess, checkers and Connect Four share it.
 */

/** The registry ids of the titles that can be played against a person at another screen. */
export const TITLES = Object.freeze(['chess', 'checkers', 'connect-four']);

/** An invitation is open this long before it expires. */
export const INVITE_TTL_MS = 120_000;

/**
 * The two keys that answer an invitation, as a solo tap: C7 plays, G6 declines.
 * Both exist on the office 76-key board (E1..G7) and the kiosk's 88 keys.
 */
export const ANSWER_KEYS = Object.freeze({ play: 96, notNow: 91 });

/** The names shown beside the buttons. */
export const ANSWER_KEY_NAMES = Object.freeze({ play: 'C7', notNow: 'G6' });

/** True when `note` (a MIDI number) is one of the two answer keys. */
export function isAnswerKey(note) {
  return note === ANSWER_KEYS.play || note === ANSWER_KEYS.notNow;
}
