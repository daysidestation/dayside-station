/**
 * A content id as a request path holds it: each part between its slashes encoded, its colon kept.
 * An id is a file's name as often as a number, and a bare `#` or `?` in it ends the path.
 */
export const encodeContentId = (id) => String(id).split('/').map((part) => encodeURIComponent(part).replace(/%3A/g, ':')).join('/');

/** The same with the source as a part of its own: `plex:12` → `plex/12`. */
export const contentIdPath = (id) => encodeContentId(id).replace(':', '/');

// Keep catalog adapters in data references. The game URL identifies the
// console and title independently of the runtime chosen for that device.
export const gameCatalogSource = 'retroarch';
const gameCatalog = gameCatalogSource + ':';
export function titlePath(id) {
  const ref = String(id);
  return ref.startsWith(gameCatalog) ? 'games/' + ref.slice(gameCatalog.length) : ref;
}

export function titleReference(path) {
  return path.startsWith('games/') ? gameCatalog + path.slice('games/'.length) : path;
}

export function windowAddress(id) {
  return `/content/${encodeContentId(titlePath(id))}`;
}

export function windowContentId({ pathname, search }) {
  if (!pathname.startsWith('/content/')) return new URLSearchParams(search).get('item');
  try {
    const ref = titleReference(decodeURIComponent(pathname.slice('/content/'.length)));
    return /^[^/:]+:/.test(ref) ? ref : null;
  } catch { return null; }
}
