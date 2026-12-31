// frontend/src/modules/Media/browse/browsePath.js
// One rule for turning a content id into a List-API browse path, shared by
// every surface that opens a container: `plex:663508` → `plex/663508`, which
// BrowseView feeds to /api/v1/list/{path}. Only the FIRST colon splits —
// ids like `files:clips/x.mp4` keep the rest of their path intact.

import { contentIdPath, encodeContentId } from '../../../../../frontend/src/lib/contentIdPath.js';

export function contentIdToBrowsePath(contentId) {
  if (contentId == null) return '';
  return String(contentId).replace(':', '/');
}

/**
 * Older shared links addressed readalong media through the generic files
 * source. Keep those links useful by entering the canonical readalong catalog.
 */
export function canonicalBrowsePath(path) {
  const clean = String(path ?? '').replace(/^\/|\/$/g, '');
  // A letter's page was once kept with its escape escaped.
  if (/\/firstCharacter\/%25[0-9A-F]{2}/i.test(clean)) return clean.replace(/%25(?=[0-9A-F]{2})/gi, '%');
  const match = clean.match(/^files\/(?:audio|video)\/readalong\/(.+)$/);
  if (!match) return path;

  const rest = match[1].replace(/\.(?:mp3|m4a|wav|flac|ogg|mp4|m4v|webm)$/i, '');
  return `readalong/${rest}`;
}

/** The List-API path for a browse path and its modifiers. */
export function buildPath(path, { modifiers = {} }) {
  const clean = String(path).replace(/^\/|\/$/g, '');
  const segs = [encodeContentId(clean)];
  if (modifiers.playable) segs.push('playable');
  if (modifiers.shuffle) segs.push('shuffle');
  if (modifiers.recent_on_top) segs.push('recent_on_top');
  // Opt out of the router's season-as-one-tile wrapping: browsing a season
  // must list its episodes, not the season itself (defect 14).
  if (modifiers.expand) segs.push('expand');
  return `api/v1/list/${segs.join('/')}`;
}

/** The first-page URL a browse list asks for — what a hover prefetch warms. */
export function browseListUrl(path, { modifiers = {}, take = 50 } = {}) {
  return `${buildPath(path, { modifiers })}?take=${take}`;
}

/** One shelf of the Catalog, by its key. `panel`: which of its panels; without it the server's first. */
export function shelfUrl(key, { panel = null } = {}) {
  return `api/v1/library/shelf/${encodeURIComponent(key)}?${panel ? `panel=${encodeURIComponent(panel)}&` : ''}`;
}

/** The library section a path lists whole (`plex/library/sections/6/all` → `6`), else null. */
export function sectionOfPath(path) {
  return /^\/?plex\/library\/sections\/(\d+)\/all\/?$/.exec(String(path ?? ''))?.[1] ?? null;
}

/** What one content id says of itself; null for an id with no source. */
export function infoUrl(contentId) {
  return /^[^:]+:/.test(contentId ?? '') ? `api/v1/info/${contentIdPath(contentId)}` : null;
}

/** The ones beside an item in the list it is in; null for an id with no source. */
export function siblingsUrl(contentId) {
  return /^[^:]+:/.test(contentId ?? '') ? `api/v1/siblings/${contentIdPath(contentId)}` : null;
}

export default contentIdToBrowsePath;
