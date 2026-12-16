/**
 * The content catalog's list route: where a client asks for a content id's
 * list (`GET /api/v1/list/<source>/<local id>`, the list router). A content id
 * is `<source>:<local id>`; only its first colon splits it, so a local id may
 * hold colons of its own. An id with no colon is passed through as a path.
 * Shared by the server and the browser; no I/O.
 */
export const LIST_ROUTE = '/api/v1/list';

/** The list route of a content id: `plex:42` -> `/api/v1/list/plex/42`. */
export function listRoute(contentId) {
  const id = String(contentId);
  const colon = id.indexOf(':');
  return `${LIST_ROUTE}/${colon < 0 ? id : `${id.slice(0, colon)}/${id.slice(colon + 1)}`}`;
}
