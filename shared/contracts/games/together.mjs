/**
 * Two-screen piano games: the event-bus topic. The server broadcasts each
 * invitation change on it as `{ event, invitation }`, and a screen's own
 * queue as `{ event: 'screen', screenId, state }`. Shared so the bus (which
 * allowlists it) and the together module name it once.
 */
export const TOGETHER_TOPIC = 'game-together';

/**
 * The player id of a screen where nobody is signed in: both the station (which seats the player) and that screen (which
 * finds its seat) compute it from the screen's id.
 */
export const guestIdFor = (screenId) => `guest-${String(screenId ?? 'screen').replace(/[^\w-]/g, '').slice(0, 40) || 'screen'}`;
