/**
 * ContentIdSharedSource — something shared by its content id (`immich:<asset>`) instead of its address
 * (ISharedMediaSource). A site mapping in the browser makes one from the page it is on.
 *
 * The id is a claim. It counts only when this household's own catalog has an item for it, so an id
 * from someone else's server is refused here and the next choice is tried.
 *
 * Reference: __docs/reference/core/share.md
 */
import { ISharedMediaSource } from "../../../../../../__app_modules/media/media-library/server/application/share/ports/ISharedMediaSource.mjs";

const CONTENT_ID = /^([a-z][a-z0-9-]{1,40}):[^\s]{1,2048}$/;
/** An address, or a share that already runs: neither names an item of the catalog. */
const NOT_ITEMS = new Set(['http', 'https', 'url', 'stream', 'share']);

export class ContentIdSharedSource extends ISharedMediaSource {
  get label() { return 'Library item'; }

  #resolveItem; #rememberAfter; #logger;

  /**
   * @param {object} deps
   * @param {(contentId: string) => Promise<object|null>} deps.resolveItem
   * @param {(contentId: string, details: object) => void} [deps.rememberAfter] - keeps what to play when the item will not
   */
  constructor({ resolveItem, rememberAfter = null, logger = console }) {
    super();
    if (typeof resolveItem !== 'function') throw new Error('ContentIdSharedSource requires resolveItem');
    this.#resolveItem = resolveItem;
    this.#rememberAfter = rememberAfter;
    this.#logger = logger;
  }

  recognize(text) {
    const provider = CONTENT_ID.exec(String(text ?? ''))?.[1];
    return provider && !NOT_ITEMS.has(provider) ? { provider, sourceId: String(text) } : null;
  }

  async #item(sourceId) {
    try {
      const item = await this.#resolveItem(sourceId);
      return item?.mediaUrl ? item : null;
    } catch (error) {
      this.#logger.info?.('share.content-id.not-found', { provider: sourceId.split(':')[0], error: String(error.message).slice(0, 80) });
      return null;
    }
  }

  async holds(sourceId) { return Boolean(await this.#item(sourceId)); }

  async preview(sourceId) {
    const item = await this.#item(sourceId);
    return item && { title: item.title ?? null, channel: item.metadata?.channel ?? null, thumbnail: item.thumbnail ?? null, durationSec: item.duration ?? null };
  }

  remember(sourceId, details) { this.#rememberAfter?.(sourceId, details); }

  /** Nothing to fetch: the use case then plays the catalog's own item. */
  async fetch(sourceId) {
    return await this.holds(sourceId)
      ? { kind: 'failed', error: 'plays from the catalog', reason: 'error' }
      : { kind: 'failed', error: 'not in the catalog', reason: 'unavailable' };
  }

  streamContentId(sourceId) { return sourceId; }
  contentIdFor(sourceId) { return sourceId; }
}

export default ContentIdSharedSource;
