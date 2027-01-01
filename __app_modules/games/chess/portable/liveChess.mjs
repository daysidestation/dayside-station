/**
 * Live chess between the piano and the tablet: what both screens and the
 * server agree on. The server broadcasts the whole game on this topic as
 * `{ event, game }` after every change, and replays open games to a screen
 * that subscribes.
 */
export { LIVE_CHESS_TOPIC } from "../../../../shared/contracts/games/liveChess.mjs";

/**
 * Both seats are taken and the game has no result yet. A `paused` game takes no moves and waits as long as it has to;
 * a `playing` one ends when a player stays away.
 */
export const isUnderWay = (game) => game?.state === 'playing' || game?.state === 'paused';

/** How often a screen says its player is still there. */
export const LIVE_CHESS_BEAT_MS = 10_000;

/** Endings that are a result of the game (a completed board game). */
export const LIVE_CHESS_RESULT_REASONS = Object.freeze([
  'checkmate', 'stalemate', 'insufficient_material', 'fifty_move_rule', 'threefold_repetition', 'resigned',
]);
