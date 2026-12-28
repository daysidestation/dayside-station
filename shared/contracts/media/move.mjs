/**
 * A move: what is playing on one screen goes to another (the phone's Move).
 *
 * One `moveId` names the whole move on every device, so its log lines join:
 * the sender's `move.source-paused` / `move.source-released`, the receiver's
 * `move.received` … `move.first-frame`, and the server's start status for
 * the target (`device-start:<target>` carries `moveId`).
 *
 * The keys ride beside the ordinary params of the commands a move is made of:
 *   - the load / queue `play-now` on the TARGET: `moveId`, `moveFrom`
 *     (the source screen's device id) and `moveFromName` (its display name);
 *   - the transport `pause` on the SOURCE: `moveId`, `moveTo` (the target's
 *     device id) and `moveToName`;
 *   - the transport `stop` on the SOURCE, with the same keys, when the sender has
 *     seen the target take it: the source closes its player and goes home.
 * Every key is optional except `moveId`; a screen without names words its card
 * from the ids.
 *
 * @module shared/contracts/media/move
 */

export const MOVE_KEYS = Object.freeze(['moveId', 'moveFrom', 'moveFromName', 'moveTo', 'moveToName']);

const MOVE_ID = /^[A-Za-z0-9:_.-]{1,100}$/;
const NAME_MAX = 80;

/** True for a usable move id (letters, digits, `:_.-`, at most 100 characters). */
export function isMoveId(value) {
  return typeof value === 'string' && MOVE_ID.test(value);
}

/**
 * The move keys of a request body or query, validated: a bad `moveId` drops the
 * whole move (the command still runs as a plain one), a bad name or device id
 * drops only that key. Returns `{}` when there is no move.
 * @param {object} source
 * @returns {{moveId?: string, moveFrom?: string, moveFromName?: string, moveTo?: string, moveToName?: string}}
 */
export function pickMoveParams(source) {
  if (!source || typeof source !== 'object' || !isMoveId(source.moveId)) return {};
  const out = { moveId: source.moveId };
  for (const key of ['moveFrom', 'moveFromName', 'moveTo', 'moveToName']) {
    const value = source[key];
    if (typeof value === 'string' && value.trim() && value.length <= NAME_MAX) out[key] = value.trim();
  }
  return out;
}
