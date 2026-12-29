/**
 * The way back to before someone else played a person's game: the last save that was the player's own.
 *
 * A save is the player's own when they started the sitting it belongs to (`origin.actor`). A save without an
 * `origin` counts as theirs too: it is older than that record, or was migrated.
 *
 * @typedef {object} RestorePoint
 * @property {string} revision    the player's own save to go back to
 * @property {string|null} actor  member id of whoever played after it, or null when nobody knows
 * @property {string} at          when that save was made (ISO time)
 */

const isPlayersOwn = ({ origin, key }) => !origin || String(origin.actor ?? '').toLowerCase() === key.user;

/** Whether a game at this save is already where the restore point leads. */
export const isAtRestorePoint = (save, point) => [save.revision, save.restoredFrom].includes(point.revision);

/**
 * The restore point the next save carries.
 *
 * It moves only when someone else saves on top of the player's own save, so any number of sittings by others in a
 * row leave it where it was. It ends when the player plays on from it.
 * @param {object|null} latest  the save before, or null when there is none or it cannot be known
 * @param {{ key: { user: string }, origin: object }} next
 * @returns {RestorePoint|null}
 */
export function nextRestorePoint(latest, next) {
  if (!latest) return null;
  const held = latest.restorePoint ?? null;
  if (isPlayersOwn(next)) return held && isAtRestorePoint(latest, held) ? null : held;
  if (!isPlayersOwn(latest)) return held;
  return { revision: latest.revision, actor: next.origin.actor ?? null, at: latest.createdAt };
}
