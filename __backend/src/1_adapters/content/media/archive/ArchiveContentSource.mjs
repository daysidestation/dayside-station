/**
 * `archive:<item>` content source — a film on the Internet Archive, streamed from archive.org
 * through the household's stream proxy. Nothing is downloaded, so a long film starts at once.
 *
 *   archive:<item>           the item's first video
 *   archive:<item>/<token>   one file of it (the name as base64url: names hold spaces and commas)
 *
 * An item is anything a person uploaded: a film, a concert, a book. Only its metadata says which,
 * so an item with no mp4 (the Archive makes one for nearly every film) is no item here.
 *
 * Reference: __docs/reference/core/share.md
 */
import { Item } from "../../../../../../__capabilities/content-catalog/server/items.mjs";

const REF = /^(?:archive:)?([A-Za-z0-9][A-Za-z0-9._-]{0,99})(?:\/([A-Za-z0-9_-]{1,400}))?$/;
const METADATA_TTL_MS = 10 * 60_000;
const METADATA_TIMEOUT_MS = 6000;

/** `<item>` or `<item>/<token>` for a page's item and file names, or null. */
export function archiveRef(item, file = '') {
  const ref = file ? `${item}/${Buffer.from(file).toString('base64url')}` : String(item ?? '');
  return REF.test(ref) ? ref : null;
}

export const archiveThumbnail = (id) => {
  const item = REF.exec(String(id ?? ''))?.[1];
  return item ? `https://archive.org/services/img/${item}` : null;
};

const first = (value) => [value].flat().find((v) => typeof v === 'string' && v.trim())?.trim() ?? null;
/** Metadata gives a length as "370.2" or "1:02:03". */
function seconds(value) {
  const total = String(value ?? '').split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return Number.isFinite(total) && total > 0 ? Math.round(total) : null;
}
const isMp4 = (file) => /\.(mp4|m4v)$/i.test(file?.name ?? '') && String(file.private) !== 'true';

export class ArchiveContentSource {
  #fetch; #clock; #logger;
  #items = new Map();

  constructor({ fetchImpl = globalThis.fetch, clock = Date.now, logger = console } = {}) {
    this.#fetch = fetchImpl;
    this.#clock = clock;
    this.#logger = logger;
  }

  get source() { return 'archive'; }
  get prefixes() { return [{ prefix: 'archive' }]; }
  getCapabilities() { return ['playable']; }

  /**
   * What the id plays: { title, creator, durationSec, thumbnail, url }, or null when the item does
   * not exist or has nothing to watch. Throws when archive.org does not answer.
   */
  async describe(id) {
    const [, item, token] = REF.exec(String(id ?? '').trim()) ?? [];
    if (!item) return null;
    const { metadata = {}, files } = await this.#metadata(item);
    const list = Array.isArray(files) ? files : [];
    const asked = token ? Buffer.from(token, 'base64url').toString() : null;
    // A link to an upload no browser plays means the mp4 the Archive made from it.
    const file = asked ? list.find((f) => f?.name === asked && isMp4(f)) ?? list.find((f) => f?.original === asked && isMp4(f)) : list.find(isMp4);
    if (!file) return null;
    return {
      title: first(metadata.title) ?? item, creator: first(metadata.creator), durationSec: seconds(file.length), thumbnail: archiveThumbnail(item),
      url: `https://archive.org/download/${item}/${file.name.split('/').map(encodeURIComponent).join('/')}`,
    };
  }

  #metadata(item) {
    const hit = this.#items.get(item);
    if (hit && this.#clock() - hit.at < METADATA_TTL_MS) return hit.promise;
    const promise = this.#fetch(`https://archive.org/metadata/${item}`, { signal: AbortSignal.timeout(METADATA_TIMEOUT_MS) })
      .then((res) => {
        if (!res.ok) throw new Error(`archive.org answered ${res.status}`);
        return res.json();
      });
    this.#items.set(item, { at: this.#clock(), promise });
    while (this.#items.size > 50) this.#items.delete(this.#items.keys().next().value);
    // An answer that never came is not remembered: the next ask tries again.
    promise.catch(() => { if (this.#items.get(item)?.promise === promise) this.#items.delete(item); });
    return promise;
  }

  async getItem(id) {
    let found;
    try { found = await this.describe(id); } catch (error) {
      this.#logger.warn?.('archive.metadata-failed', { error: error.message });
      return null;
    }
    if (!found) return null;
    const item = new Item({
      id: `archive:${String(id).trim().replace(/^archive:/, '')}`, title: found.title, thumbnail: found.thumbnail,
      metadata: { contentFormat: 'video', ...(found.creator ? { channel: found.creator } : {}) },
    });
    // Item does not take these; PlayResponseService reads them as own properties.
    item.mediaUrl = { kind: 'stream-proxy', sourceUrl: found.url, profile: null };
    item.mediaType = 'video';
    item.duration = found.durationSec;
    return item;
  }

  async getList() { return []; }
  async resolvePlayables(id) {
    const item = await this.getItem(id);
    return item ? [item] : [];
  }
  async resolveSiblings() { return null; }
  getStoragePath() { return 'archive'; }
  /** The whole film, from its first second. */
  describePlayback() { return { contentTimeline: { rendererStartSeconds: 0, contentStartSeconds: 0 } }; }
}

export default ArchiveContentSource;
