// Game and console references are independent of the runtime. Existing
// catalog keys and activity reports remain valid at storage boundaries.
export const gameCatalogSource = 'retroarch';
const GAME_ID = /^(game|retroarch|arcade):([^\s/:]+\/[^\s/:]+)$/;
const CONSOLE_ID = /^(console|retroarch):([^\s/:]+)$/;

export function gameReference(id) {
  if (typeof id !== 'string') return null;
  const game = GAME_ID.exec(id);
  if (game) return 'game:' + game[2];
  const system = CONSOLE_ID.exec(id);
  return system ? 'console:' + system[2] : null;
}

// Only translate explicit portable IDs at lookup boundaries. An arcade
// observation or effect must never turn into a launch as a side effect.
export function resolveGameReference(id) {
  return typeof id === 'string' && /^(game|console):/.test(id) ? catalogReference(id) : id;
}

export function catalogReference(id) {
  const ref = gameReference(id);
  return ref ? gameCatalogSource + ref.slice(ref.indexOf(':')) : id;
}

/** Whether a content id is a game's. The one place a game is known by its id. */
export function isGameId(id) {
  return typeof id === 'string' && GAME_ID.test(id);
}

/**
 * The one id the play meter records a game of the web library under: its place in the household's catalog, which
 * is also what a console reports. A game with no place there keeps its library's own id.
 */
export const playedGameId = ({ catalogId = null, system, id }) => `arcade:${catalogId || `${system}/${id}`}`;

/**
 * The format of an item on its way to a player, for an item that may not name one yet (a search row, an old
 * snapshot). A game is one by its id, whatever an old record calls it, or by its type. Anything else that names
 * no format is taken for a video until its /play answer names it.
 */
export function formatOf(item) {
  if (isGameId(item?.contentId ?? item?.id)) return 'game';
  return item?.format ?? ((item?.type ?? item?.metadata?.type) === 'game' ? 'game' : 'video');
}

/** The play meter's id for a page: its own id, and a browser's without its colon (`browser:<token>`). */
export const meterDeviceId = (id) => String(id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
