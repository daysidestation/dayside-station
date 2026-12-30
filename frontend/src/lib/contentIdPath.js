/**
 * A content id as a request path holds it: each part between its slashes encoded, its colon kept.
 * An id is a file's name as often as a number, and a bare `#` or `?` in it ends the path.
 */
export const encodeContentId = (id) => String(id).split('/').map((part) => encodeURIComponent(part).replace(/%3A/g, ':')).join('/');

/** The same with the source as a part of its own: `plex:12` → `plex/12`. */
export const contentIdPath = (id) => encodeContentId(id).replace(':', '/');
