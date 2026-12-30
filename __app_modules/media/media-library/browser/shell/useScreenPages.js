import { useEffect, useState } from 'react';
import { validatePageManifest } from '@shared-contracts/reading/pageManifest.mjs';
import { DaysideAPI } from '@/lib/api.mjs';
import { stationOrigin } from '@/lib/stationAddress.js';
import { inTime } from '../shared/waits.jsx';

/** A picture of the station's, from wherever this runs: a client with pages of its own is not at the station's address. */
export const stationPicture = (path) => (typeof path === 'string' && path.startsWith('/') ? stationOrigin() + path : path || null);

const isPhoto = (item) => item?.format === 'image';
/** Something a remote can show the pages of: a scanned document, or a photo. */
export const hasPages = (item) => isPhoto(item) || item?.format === 'readable_paged';

const sized = (url, width) => `${stationPicture(url)}${url.includes('?') ? '&' : '?'}w=${width}`;

async function pagesOf({ contentId, format }, signal) {
  const at = contentId.indexOf(':');
  const path = `${encodeURIComponent(contentId.slice(0, at))}/${contentId.slice(at + 1).split('/').map(encodeURIComponent).join('/')}`;
  if (isPhoto({ format })) {
    const { imageUrl, image, metadata } = await DaysideAPI(`api/v1/info/${path}`, {}, 'GET', { signal });
    if (!(imageUrl || image)) return false;
    return { photo: true, contents: [], pages: [{ index: 1, width: metadata?.width, height: metadata?.height, picture: stationPicture(imageUrl || image) }] };
  }
  const manifest = await DaysideAPI(`api/v1/content/manifest/${path}`, {}, 'GET', { signal });
  if (!validatePageManifest(manifest).valid) return false;
  return { photo: false, rtl: manifest.readingDirection === 'rtl', contents: manifest.contents ?? [],
    pages: manifest.pages.map((page) => ({ ...page, picture: sized(page.url, 800), small: page.thumbnail ? stationPicture(page.thumbnail) : sized(page.url, 300) })) };
}

/**
 * `{ pages, error }` of what is on a screen. `pages`: undefined while they are fetched, null when they could not be read,
 * false when it has none to show here. A new `attempt` reads them again.
 */
export function useScreenPages(contentId, format, attempt = 0) {
  const [found, setFound] = useState({});
  useEffect(() => {
    const request = new AbortController();
    const settle = (pages, error = null) => { if (!request.signal.aborted) setFound({ contentId, attempt, pages, error }); };
    // Pages that come after their time still take their place.
    inTime(pagesOf({ contentId, format }, request.signal).then(settle)).catch((error) => settle(null, error));
    return () => request.abort();
  }, [contentId, format, attempt]);
  const mine = found.contentId === contentId && found.attempt === attempt ? found : {};
  return { pages: mine.pages, error: mine.error ?? null };
}
