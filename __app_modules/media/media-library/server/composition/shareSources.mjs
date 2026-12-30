/**
 * The media sites the station can play a shared link from, in the order they are asked.
 *
 * The last looks for something to play at any other address. To add a site: write its ISharedMediaSource, whose
 * `recognize` says which addresses are its own, and list it here. The share page looks a link up only when its address is
 * in `household/share/chromium/share/known-sites.js` or a site mapping read it, so a new site needs a line there too.
 *
 * Reference: __docs/reference/core/share.md
 */
import { YouTubeSharedVideoSource } from '#adapters/content/media/youtube/YouTubeSharedVideoSource.mjs';
import { ArchiveSharedVideoSource } from '#adapters/content/media/archive/ArchiveSharedVideoSource.mjs';
import { ContentIdSharedSource } from '#adapters/content/media/share/ContentIdSharedSource.mjs';
import { WebSharedSource } from '#adapters/content/media/share/WebSharedSource.mjs';
import { LibrarySharedSource } from '#adapters/content/media/share/LibrarySharedSource.mjs';

const SITES = [
  { site: 'youtube', create: ({ fetcher, probeImage, metadata, logger }) => new YouTubeSharedVideoSource({ fetcher, probeImage, metadata, logger }) },
  { site: 'archive', create: ({ archive, logger }) => new ArchiveSharedVideoSource({ videos: archive, logger }) },
  // A page of the household's own Immich, Komga or Plex (shared/contracts/media/selfHosted.mjs).
  { site: 'library', create: ({ resolveItem, plexServer, logger }) => new LibrarySharedSource({ resolveItem, plexServer, logger }) },
  // Not a site: something shared by its content id.
  { site: 'content', create: ({ resolveItem, web, logger }) => new ContentIdSharedSource({ resolveItem, rememberAfter: web && ((id, details) => web.rememberAfter(id, details)), logger }) },
  // Any other address. It takes them all, so it stays last.
  { site: 'web', create: ({ web }) => web && new WebSharedSource({ lookup: web.lookup, content: web }) },
];

/** @returns {Record<string, import('../application/share/ports/ISharedMediaSource.mjs').ISharedMediaSource>} by site, in order */
export function createShareSources(deps) {
  return Object.fromEntries(SITES.map(({ site, create }) => [site, create(deps)]).filter(([, source]) => source));
}
