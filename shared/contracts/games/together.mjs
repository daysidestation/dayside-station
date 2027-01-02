/**
 * Two-screen piano games: the event-bus topic. The server broadcasts each
 * invitation change on it as `{ event, invitation }`, and a screen's own
 * queue as `{ event: 'screen', screenId, state }`. Shared so the bus (which
 * allowlists it) and the together module name it once.
 */
export const TOGETHER_TOPIC = 'game-together';
