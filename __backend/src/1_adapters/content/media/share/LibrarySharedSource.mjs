/**
 * LibrarySharedSource — the share router's source for the household's own libraries (ISharedMediaSource): a photo open
 * in Immich, a magazine in Komga or a film in Plex, shared from its page.
 *
 * `libraryPage` (#shared/contracts/media/selfHosted.mjs) turns the page's address into the id Media already plays. That
 * library's content source describes and streams it, so nothing is fetched. The address is a claim: it counts only when
 * the item is in this household's library, and a Plex number only when it is from this household's server, because the
 * same number is some other film on every other one.
 *
 * Reference: __docs/reference/core/share.md
 */
import { ISharedMediaSource } from "../../../../../../__app_modules/media/media-library/server/application/share/ports/ISharedMediaSource.mjs";
import { libraryPage } from '#shared/contracts/media/selfHosted.mjs';

/** Pages and pictures: nothing about them plays. */
const LOOKED_AT = new Set(['readable_paged', 'readable_flow', 'image']);

export class LibrarySharedSource extends ISharedMediaSource {
  get label() { return 'Library page'; }

  #resolveItem; #plexServer; #logger;

  /**
   * @param {object} deps
   * @param {(contentId: string) => Promise<object|null>} deps.resolveItem - the catalog's item for a content id
   * @param {() => Promise<string|null>} [deps.plexServer] - the id of the household's Plex server
   */
  constructor({ resolveItem, plexServer = async () => null, logger = console }) {
    super();
    if (typeof resolveItem !== 'function') throw new Error('LibrarySharedSource requires resolveItem');
    this.#resolveItem = resolveItem;
    this.#plexServer = plexServer;
    this.#logger = logger;
  }

  /** `sourceId` is the content id, with the server it is claimed to be from after an `@`. */
  recognize(url) {
    const page = libraryPage(String(url ?? ''));
    return page && { provider: page.app, sourceId: `${page.app}:${page.item}${page.server ? `@${page.server}` : ''}` };
  }

  async #item(sourceId) {
    const [, server] = sourceId.split('@');
    const app = sourceId.split(':')[0];
    try {
      if (server && server !== (await this.#plexServer())?.toLowerCase()) {
        this.#logger.info?.('share.library.other-server', { app });
        return null;
      }
      const item = await this.#resolveItem(this.contentIdFor(sourceId));
      if (!item) this.#logger.info?.('share.library.not-found', { app });
      return item ?? null;
    } catch (error) {
      this.#logger.warn?.('share.library.failed', { app, error: String(error.message).slice(0, 80) });
      return null;
    }
  }

  async holds(sourceId) { return Boolean(await this.#item(sourceId)); }

  async preview(sourceId) {
    const item = await this.#item(sourceId);
    const { location, grandparentTitle, parentTitle } = item?.metadata ?? {};
    // What it is, so that the button can say Read or Show. A film says nothing.
    const format = item?.metadata?.contentFormat ?? (item?.mediaType === 'image' ? 'image' : null);
    return item && { ...(LOOKED_AT.has(format) && { format }), title: item.title ?? null, channel: location ?? grandparentTitle ?? parentTitle ?? null, thumbnail: item.thumbnail ?? null, durationSec: item.duration ?? null };
  }

  /** Nothing to fetch: the use case then plays the library's own copy. */
  async fetch(sourceId) {
    return await this.holds(sourceId)
      ? { kind: 'failed', error: 'plays from the library', reason: 'error' }
      : { kind: 'failed', error: 'not in the library', reason: 'unavailable' };
  }

  streamContentId(sourceId) { return sourceId.split('@')[0]; }
  contentIdFor(sourceId) { return this.streamContentId(sourceId); }
}

export default LibrarySharedSource;
