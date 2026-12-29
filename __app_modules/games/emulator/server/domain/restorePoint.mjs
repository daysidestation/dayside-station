/**
 * The way back to before someone else played a person's game: the last save that was the player's own.
 *
 * A save is the player's own when they started the sitting it belongs to (`origin.actor`). A save that does not
 * say who started it counts as theirs too: it is older than this record, or was migrated.
 *
 * @typedef {object} RestorePoint
 * @property {string} revision  the player's own save to go back to
 * @property {string} actor     member id of whoever played after it
 * @property {string} at        when that save was made (ISO time)
 */

const isPlayersOwn = (save) => {
  const actor = save.origin?.actor;
  return !actor || actor.toLowerCase() === save.key.user;
};

/** Whether a game at this save is already where the restore point leads. */
export const isAtRestorePoint = (save, point) => [save?.revision, save?.restoredFrom].includes(point.revision);

/**
 * The restore point to hold once `next` follows `current`.
 *
 * It moves only when someone else saves on top of the player's own save, so any number of sittings by others in a
 * row leave it where it was. It ends when the player plays on from it.
 * @param {object} saves
 * @param {RestorePoint|null} saves.held
 * @param {object|null} saves.current
 * @param {object} saves.next
 * @param {boolean} saves.isRepair  `current` was picked by hand and may be older than the save that is held
 * @returns {RestorePoint|null}
 */
export function nextRestorePoint({ held, current, next, isRepair }) {
  if (isPlayersOwn(next)) return held && isAtRestorePoint(current, held) ? null : held;
  if (!current || !isPlayersOwn(current)) return held;
  if (isRepair && held && held.at >= current.createdAt) return held;
  return { revision: current.revision, actor: next.origin.actor, at: current.createdAt };
}
