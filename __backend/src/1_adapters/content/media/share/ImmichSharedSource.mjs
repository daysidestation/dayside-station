/**
 * ImmichSharedSource — the share router's source for the household's own photo library
 * (ISharedMediaSource): a photo or clip open in Immich, shared from its page.
 *
 *   https://<the Immich web address>/photos/<asset>     (also inside an album, a person or a search)
 *
 * It only turns the page's address into the id Media already plays, `immich:<asset>`. The
 * `immich:` content source describes it and streams it, so nothing is fetched.
 *
 * Reference: __docs/reference/core/share.md
 */
import { ISharedMediaSource } from "../../../../../../__app_modules/media/media-library/server/application/share/ports/ISharedMediaSource.mjs";

export const IMMICH_PROVIDER = 'immich';
const ASSET = /\/photos\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i;

export class ImmichSharedSource extends ISharedMediaSource {
  get label() { return 'Photo library item'; }

  #origin; #resolveItem; #logger;

  /**
   * @param {object} deps
   * @param {string|null} deps.webUrl - where people open Immich; without it no link is recognised
   * @param {(contentId: string) => Promise<object|null>} deps.resolveItem - the catalog's item for a content id
   */
  constructor({ webUrl, resolveItem, logger = console }) {
    super();
    if (typeof resolveItem !== 'function') throw new Error('ImmichSharedSource requires resolveItem');
    try { this.#origin = new URL(webUrl).origin; } catch { this.#origin = null; }
    this.#resolveItem = resolveItem;
    this.#logger = logger;
  }

  recognize(url) {
    try {
      const { origin, pathname } = new URL(String(url ?? ''));
      const sourceId = origin === this.#origin ? ASSET.exec(pathname)?.[1]?.toLowerCase() : null;
      return sourceId ? { provider: IMMICH_PROVIDER, sourceId } : null;
    } catch { return null; }
  }

  async preview(sourceId) {
    try {
      const item = await this.#resolveItem(this.contentIdFor(sourceId));
      return item && { title: item.title ?? null, channel: item.metadata?.location ?? null, thumbnail: item.thumbnail ?? null, durationSec: item.duration ?? null };
    } catch (error) {
      this.#logger.warn?.('share.immich.preview-failed', { error: error.message });
      return null;
    }
  }

  /** Nothing to fetch: the use case then plays the library's own copy. */
  async fetch(sourceId) {
    return await this.preview(sourceId)
      ? { kind: 'failed', error: 'plays from the photo library', reason: 'error' }
      : { kind: 'failed', error: 'not in the photo library', reason: 'unavailable' };
  }

  streamContentId(sourceId) { return `${IMMICH_PROVIDER}:${sourceId}`; }
  contentIdFor(sourceId) { return this.streamContentId(sourceId); }
}

export default ImmichSharedSource;
