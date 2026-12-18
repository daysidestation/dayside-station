/**
 * gameAccessPolicy — whether a player is offered games at all.
 *
 * This is the OUTERMOST of the four things standing between a child and a
 * game, and the only one that is not a lock. The school lock, the match gate
 * and the day's budget all say "not yet, and here is what would change that".
 * This one says the games are not for this player, and nothing they do today
 * changes it — so it is checked FIRST and never renders a route to unlock.
 *
 * It is deliberately a flat list of ids rather than a `users: { id: {...} }`
 * map like `gameGate` and `gameAddressing`. Those carry a settings object per
 * child; this carries one fact, and a map would invite a second setting to be
 * hung off it that this policy has no meaning for.
 *
 * Absent config means everyone may play — a household that has never heard of
 * this key must behave exactly as it always did.
 */

/** Ids, lowercased and trimmed; anything unusable is dropped rather than guessed at. */
function idsFrom(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Which games this player is offered. `null` means every game (the player is not
 * in `disabledFor`). For a player in `disabledFor`, `allow: { <id>: [gameId, ...] }`
 * names the games still offered to them (owner, 2026-12-18: games off for a
 * player, but one game kept); with no entry the list is empty — games are off.
 *
 * @param {{disabledFor?: string[], allow?: Object<string, string[]>}|null|undefined} gameAccess
 * @param {string|null|undefined} learnerId
 * @returns {Set<string>|null}
 */
export function gamesOfferedTo(gameAccess, learnerId) {
  if (typeof learnerId !== 'string' || !learnerId.trim()) return null;
  const id = learnerId.trim().toLowerCase();
  if (!idsFrom(gameAccess?.disabledFor).includes(id)) return null;
  const allow = gameAccess?.allow && typeof gameAccess.allow === 'object' ? gameAccess.allow : {};
  const key = Object.keys(allow).find((k) => k.trim().toLowerCase() === id);
  return new Set(idsFrom(key ? allow[key] : []));
}

/** True when this game may be offered to this player (by this policy alone). */
export function gameOfferedTo(gameAccess, learnerId, gameId) {
  const offered = gamesOfferedTo(gameAccess, learnerId);
  return offered === null || offered.has(String(gameId ?? '').trim().toLowerCase());
}

/**
 * @param {{disabledFor?: string[], allow?: Object<string, string[]>}|null|undefined} gameAccess The `gameAccess` config block.
 * @param {string|null|undefined} learnerId The player being asked about.
 * @returns {boolean} True when NO game may be offered to this player.
 */
export function gamesDisabledFor(gameAccess, learnerId) {
  const offered = gamesOfferedTo(gameAccess, learnerId);
  return offered !== null && offered.size === 0;
}

export default gamesDisabledFor;
