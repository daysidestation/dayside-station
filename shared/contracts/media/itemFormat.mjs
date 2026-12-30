// `retroarch:<console>/<game>` is a catalog game, `arcade:<system>/<game>` one in an arcade. The rest of
// `arcade:` is not: `arcade:menu` is the menu, `arcade:<effect>` a hold on the lights.
const GAME_ID = /^(retroarch|arcade):[^\s/:]+\/[^\s/:]+$/;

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
