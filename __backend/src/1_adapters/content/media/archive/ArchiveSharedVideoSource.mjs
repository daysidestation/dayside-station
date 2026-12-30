/**
 * ArchiveSharedVideoSource — the share router's Internet Archive source (ISharedMediaSource).
 *
 *   https://archive.org/details/<item>[/<file>]     (also /embed/ and /download/)
 *   https://archive.org/details/<item>/start/<a>/end/<b>     a clip of a television recording
 *
 * A link is recognised by its address. Whether the item holds a film is the content source's
 * answer: without one there is no preview, and the share page offers no screen.
 *
 * Reference: __docs/reference/core/share.md
 */
import { ISharedMediaSource } from "../../../../../../__app_modules/media/media-library/server/application/share/ports/ISharedMediaSource.mjs";
import { archiveRef, archiveThumbnail } from './ArchiveContentSource.mjs';

export const ARCHIVE_PROVIDER = 'archive';
const HOSTS = new Set(['archive.org', 'www.archive.org']);
const PAGES = new Set(['details', 'embed', 'download']);
const VIDEO = /\.(mp4|m4v|mkv|webm|ogv|mpe?g|avi|mov)$/i;

export class ArchiveSharedVideoSource extends ISharedMediaSource {
  get label() { return 'Internet Archive video'; }
  get imageHosts() { return ['archive.org']; }

  #videos; #logger;

  /** @param {{ videos: { describe(id: string): Promise<object|null> } }} deps - the `archive:` content source */
  constructor({ videos, logger = console }) {
    super();
    if (!videos?.describe) throw new Error('ArchiveSharedVideoSource requires videos');
    this.#videos = videos;
    this.#logger = logger;
  }

  recognize(url) {
    try {
      const { protocol, hostname, pathname } = new URL(String(url ?? ''));
      if (!/^https?:$/.test(protocol) || !HOSTS.has(hostname.toLowerCase())) return null;
      const [page, item, ...rest] = pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const file = rest.join('/');
      const clip = /^start\/(\d{1,6})(?:\.\d+)?\/end\/(\d{1,6})(?:\.\d+)?$/.exec(file)?.slice(1) ?? null;
      const sourceId = PAGES.has(page) ? archiveRef(item, VIDEO.test(file) ? file : '', clip) : null;
      return sourceId ? { provider: ARCHIVE_PROVIDER, sourceId } : null;
    } catch { return null; }
  }

  async preview(sourceId) {
    try {
      const found = await this.#videos.describe(sourceId);
      return found && { title: found.title, channel: found.creator, thumbnail: found.thumbnail, durationSec: found.durationSec };
    } catch (error) {
      this.#logger.warn?.('share.archive.preview-failed', { error: error.message });
      return null;
    }
  }

  /** False when the Archive answers that there is nothing here to watch. */
  async holds(sourceId) {
    try { return Boolean(await this.#videos.describe(sourceId)); } catch { return true; }
  }

  fallbackThumbnail(sourceId) { return archiveThumbnail(sourceId); }

  /** Nothing to fetch: the use case then plays the stream, which is how a film here always plays. */
  async fetch(sourceId) {
    try {
      return await this.#videos.describe(sourceId)
        ? { kind: 'failed', error: 'plays from archive.org', reason: 'error' }
        : { kind: 'failed', error: 'no video in this item', reason: 'unavailable' };
    } catch (error) {
      return { kind: 'failed', error: error.message, reason: 'error' };
    }
  }

  streamContentId(sourceId) { return `${ARCHIVE_PROVIDER}:${sourceId}`; }
  contentIdFor(sourceId) { return this.streamContentId(sourceId); }
}

export default ArchiveSharedVideoSource;
