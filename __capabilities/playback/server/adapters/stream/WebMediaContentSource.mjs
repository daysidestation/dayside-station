/**
 * WebMediaContentSource — `url:<address>`, any web address as a content id.
 *
 * The address may be written plainly (`url:https://…`) or as the token `webMediaId` makes, which is
 * safe in a path. It is the page's address that is kept, never the media's own, so an item saved in
 * a list still plays after its media address has expired: each play looks it up again.
 *
 * Reference: __docs/reference/content/stream-sources.md
 */
import { PlayableItem } from '../../../../content-catalog/server/items.mjs';
import { webMediaAddress, webMediaId } from '../../domain/webMediaId.mjs';

const DETAILS_MAX = 200;

export class WebMediaContentSource {
  #lookup;
  /** Details a person sent with an address. They win over what the page says. */
  #sent = new Map();

  /** @param {{ lookup: import('./WebMediaLookup.mjs').WebMediaLookup }} deps */
  constructor({ lookup }) { this.#lookup = lookup; }

  /** What the share router asks, so that a share and its play are one lookup. */
  get lookup() { return this.#lookup; }
  get source() { return 'url'; }
  get prefixes() { return [{ prefix: 'url' }]; }
  getCapabilities() { return ['playable']; }

  /** @param {{ title?: string, cover?: string, author?: string, durationSec?: number }} details */
  remember(address, details) {
    this.#sent.delete(address);
    this.#sent.set(address, details);
    while (this.#sent.size > DETAILS_MAX) this.#sent.delete(this.#sent.keys().next().value);
  }

  async getItem(id) {
    const address = webMediaAddress(id);
    const found = address && await this.#lookup.find(address);
    if (found?.kind !== 'media') return null;
    const sent = this.#sent.get(address) ?? {};
    const channel = sent.author ?? found.author;
    // Never waits for a cover: the item is what a screen is waiting to play.
    const thumbnail = sent.cover ?? (await this.#lookup.cover(address, { waitMs: 0 })).cover;
    return new PlayableItem({
      id: webMediaId(address), source: 'url', title: sent.title ?? found.title ?? sent.tabTitle ?? found.guess,
      type: found.format === 'image' ? 'image' : found.format === 'audio' ? 'audio' : 'video',
      duration: sent.durationSec ?? found.durationSec, thumbnail, resumable: false,
      mediaType: found.format,
      mediaUrl: { kind: 'stream-proxy', sourceUrl: found.mediaUrl, profile: null },
      metadata: { contentFormat: found.format, sourceUrl: address, ...(channel && { channel }), ...(found.live && { live: true }) },
    });
  }

  async getList() { return []; }
  async resolvePlayables(id) {
    const item = await this.getItem(id);
    return item ? [item] : [];
  }
  async resolveSiblings() { return null; }
  getStoragePath() { return 'url'; }
  /** A recording is whole, from its first second. A live stream has no such line, nor has a picture. */
  describePlayback(item) {
    if (item?.metadata?.live || !['video', 'hls_video'].includes(item?.mediaType)) return {};
    return { contentTimeline: { rendererStartSeconds: 0, contentStartSeconds: 0 } };
  }
}

export default WebMediaContentSource;
