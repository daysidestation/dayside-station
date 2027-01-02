/**
 * The keys that answer an invitation, the same on every screen and for every game. Both are white keys above the
 * launcher's span (C4 to E5), so they are on the piano's keyboard and on the office's 76-key one (E1 to G7), and a
 * game's own keys do not clash with them.
 */
export const INVITATION_KEYS = Object.freeze({
  play: Object.freeze({ note: 79, name: 'G5' }),
  notNow: Object.freeze({ note: 77, name: 'F5' }),
});

/** How often a screen checks in, and so how soon it shows an invitation. */
export const INVITATION_POLL_MS = 1_000;

/** The ids a screen checks in with. */
export const HOUSE_SCREENS = Object.freeze({ piano: 'piano', office: 'office' });

/** "the office", for a sentence. */
export const screenInWords = (screen) => `the ${String(screen?.name ?? screen?.screenName ?? 'other screen').toLowerCase()}`;
