/**
 * Content ids in the Fitness app. The server knows the household's own source,
 * so its ids travel bare ("662027", a folder path). An installed Starter Library
 * item is not from that source: its id keeps `starter:` everywhere and is never
 * given another source.
 */
export const isStarterId = (id) => String(id ?? '').startsWith('starter:');

/** The id without its source; a starter id stays whole. */
export const bareContentId = (id) => (isStarterId(id) ? String(id) : String(id).replace(/^[a-z]+:/i, ''));

/** `source:id` for a bare id of `source`; a starter id is already complete. */
export const compoundContentId = (source, id) => (isStarterId(id) ? String(id) : `${source}:${id}`);

/** The id as an API route takes it: `play/<path>`, `info/<path>`, `display/<path>`. */
export const contentPath = (source, id) => (isStarterId(id) ? String(id) : `${source}/${id}`);

/** Splits `source:id`; an id with no source is the household's Plex. */
export function parseContentId(contentId) {
  if (!contentId) return { source: 'plex', localId: '' };
  if (isStarterId(contentId)) return { source: 'starter', localId: String(contentId) };
  const colonIdx = contentId.indexOf(':');
  if (colonIdx === -1) return { source: 'plex', localId: contentId };
  return { source: contentId.slice(0, colonIdx).trim(), localId: contentId.slice(colonIdx + 1).trim() };
}
