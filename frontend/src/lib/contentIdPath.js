import { catalogReference, gameCatalogSource, gameReference } from '../../../shared/contracts/media/itemFormat.mjs';

export { gameCatalogSource };

/**
 * A content id as a request path holds it: each part between its slashes encoded, its colon kept.
 * An id is a file's name as often as a number, and a bare `#` or `?` in it ends the path.
 */
export const encodeContentId = (id) => String(id).split('/').map((part) => encodeURIComponent(part).replace(/%3A/g, ':')).join('/');

/** The same with the source as a part of its own: `plex:12` → `plex/12`. */
export const contentIdPath = (id) => encodeContentId(id).replace(':', '/');

export function titlePath(id) {
  const ref = gameReference(id);
  return ref ? 'games/' + ref.slice(ref.indexOf(':') + 1) : String(id);
}

export function titleReference(path) {
  if (!path.startsWith('games/')) return gameReference(path) ?? path;
  const local = path.slice('games/'.length);
  return gameReference((local.includes('/') ? 'game:' : 'console:') + local);
}

// Existing Library pages use storage keys for artwork, history and favorites.
export const libraryReference = path => catalogReference(titleReference(path));

export function windowAddress(id) {
  return `/content/${encodeContentId(titlePath(id))}`;
}

export function windowContentId({ pathname, search }) {
  if (!pathname.startsWith('/content/')) return new URLSearchParams(search).get('item');
  try {
    const ref = titleReference(decodeURIComponent(pathname.slice('/content/'.length)));
    return ref && /^[^/:]+:/.test(ref) ? ref : null;
  } catch { return null; }
}
