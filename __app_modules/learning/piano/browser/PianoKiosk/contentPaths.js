// contentPaths.js — one place that knows how a configured library id becomes an
// address. A bare id, or `plex:<id>`, is a Plex item and keeps the short address
// it has always had. Any other id names its source: `files:video/piano-courses`
// is a folder in the household's own media, and its slashes are encoded so the
// whole id stays one route segment.

const isNamed = (id) => /^[a-z][a-z0-9-]*:/i.test(id);

/** The id without Plex's prefix; an id from another source keeps its own. */
export const bareId = (raw) => String(raw || '').replace(/^plex:/, '');

/** The route segment for a course, album or show. */
export function idSegment(raw) {
  const id = bareId(raw);
  return isNamed(id) ? encodeURIComponent(id) : id;
}

/** The route segment for a playable item; a Plex one keeps its `plex:` prefix. */
export function contentSegment(raw) {
  const id = String(raw || '');
  return /^plex:/i.test(id) || !isNamed(id) ? id : encodeURIComponent(id);
}

function sourcePath(kind, raw, plexPath) {
  const id = bareId(raw);
  if (!isNamed(id)) return plexPath(id);
  const colon = id.indexOf(':');
  return `api/v1/${kind}/${id.slice(0, colon)}/${id.slice(colon + 1).split('/').map(encodeURIComponent).join('/')}`;
}

/** What is inside a collection. */
export const listPath = (raw) => sourcePath('list', raw, (id) => `api/v1/list/plex/${id}`);
/** The playable tracks of an album or playlist. */
export const queuePath = (raw) => sourcePath('queue', raw, (id) => `api/v1/queue/plex:${id}`);

/**
 * The address one level below, or above, the one in the address bar. A relative
 * `navigate` starts from the matched route, whose ids are already decoded, and
 * a folder name holding `#` or `?` would then cut the address short.
 */
export const childPath = (pathname, segment) => `${pathname.replace(/\/+$/, '')}/${segment}`;
export const parentPath = (pathname) => pathname.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
