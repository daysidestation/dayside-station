/**
 * The media sites the station can play a shared link from, in the order they are asked.
 *
 * A link one of these takes opens the share page on Screen, before anything is guessed about it.
 * The last looks for something to play at any other address; a link where it finds nothing is a note. To add a site: write its ISharedMediaSource, whose `recognize` says
 * which addresses are its own, and list it here. Nothing else, in the browser or the server,
 * keeps a list of sites.
 *
 * Reference: __docs/reference/core/share.md
 */
import { YouTubeSharedVideoSource } from '#adapters/content/media/youtube/YouTubeSharedVideoSource.mjs';
import { ArchiveSharedVideoSource } from '#adapters/content/media/archive/ArchiveSharedVideoSource.mjs';
import { ContentIdSharedSource } from '#adapters/content/media/share/ContentIdSharedSource.mjs';
import { WebSharedSource } from '#adapters/content/media/share/WebSharedSource.mjs';
import { ImmichSharedSource } from '#adapters/content/media/share/ImmichSharedSource.mjs';

const SITES = [
  { site: 'youtube', create: ({ fetcher, probeImage, metadata, logger }) => new YouTubeSharedVideoSource({ fetcher, probeImage, metadata, logger }) },
  { site: 'archive', create: ({ archive, logger }) => new ArchiveSharedVideoSource({ videos: archive, logger }) },
  { site: 'immich', create: ({ immichWebUrl, resolveItem, logger }) => new ImmichSharedSource({ webUrl: immichWebUrl, resolveItem, logger }) },
  // Not a site: something shared by its content id.
  { site: 'content', create: ({ resolveItem, web, logger }) => new ContentIdSharedSource({ resolveItem, rememberAfter: web && ((id, details) => web.rememberAfter(id, details)), logger }) },
  // Any other address. It takes them all, so it stays last.
  { site: 'web', create: ({ web }) => web && new WebSharedSource({ lookup: web.lookup, content: web }) },
];

/** @returns {Record<string, import('../application/share/ports/ISharedMediaSource.mjs').ISharedMediaSource>} by site, in order */
export function createShareSources(deps) {
  return Object.fromEntries(SITES.map(({ site, create }) => [site, create(deps)]).filter(([, source]) => source));
}
