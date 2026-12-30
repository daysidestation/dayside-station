/**
 * The shape of the picture on each row of a list answer: `art: {url, shape}`.
 *
 * The shape comes from the picture's known size (its source's `metadata`), else the
 * size measured here, else the shape its source states. With none of these it is
 * null, "not known", never a guess from the item's type: the picture of a programme
 * or a saved query can have any shape.
 *
 * Measuring never holds an answer up. A picture not yet measured answers null and is
 * measured behind it, two at a time; the next answer has its shape. What was
 * measured is kept by address in `store`, so each picture is asked for once.
 *
 * @module content-catalog/application/ArtShapes
 */
import { ART_SHAPES, sizeShapeOf, statedShapeOf, shapeFromSize } from '../domain/media/mediaArt.mjs';

const SHAPES = new Set(ART_SHAPES);
// A picture that could not be measured is left alone for this long.
const FAILED_TTL_MS = 30 * 60 * 1000;
const MAX_FAILED = 1000;

const pictureOf = (item) => {
  const url = item?.thumbnail ?? item?.imageUrl ?? item?.image ?? null;
  return typeof url === 'string' && url ? url : null;
};

export class ArtShapes {
  #measure;
  #store;
  #clock;
  #logger;
  #concurrency;
  #maxWaiting;
  /** url → when it failed */
  #failed = new Map();
  /** Addresses waiting or being measured. */
  #asked = new Set();
  #waiting = [];
  #active = 0;

  /**
   * @param {Object} [deps]
   * @param {((url: string) => Promise<{width: number, height: number}|null>)|null} [deps.measure] - absent: nothing is measured
   * @param {{get: (url: string) => string|undefined, set: (url: string, shape: string) => void}} [deps.store]
   * @param {number} [deps.maxWaiting] - more than this waiting are dropped; the next answer asks again
   */
  constructor({ measure = null, store = new Map(), clock = Date, logger = console, concurrency = 2, maxWaiting = 200 } = {}) {
    this.#measure = typeof measure === 'function' ? measure : null;
    this.#store = store;
    this.#clock = clock;
    this.#logger = logger;
    this.#concurrency = concurrency;
    this.#maxWaiting = maxWaiting;
  }

  /** The measured shape of a picture, or null; one not measured yet is measured behind the answer. */
  shapeOf(url) {
    if (typeof url !== 'string' || !url) return null;
    const known = this.#store.get(url);
    if (SHAPES.has(known)) return known;
    this.#ask(url);
    return null;
  }

  /**
   * The art of a catalog item, or of a row that carries only its picture's address.
   * @param {Object|null} item
   * @param {{trustStated?: boolean}} [options] - `trustStated`: do not measure a picture whose
   *   source states a shape (a search answers hundreds of rows, once per keystroke)
   * @returns {{url: string|null, shape: string|null}}
   */
  artOf(item, { trustStated = false } = {}) {
    const url = pictureOf(item);
    if (!url) return { url: null, shape: null };
    const stated = statedShapeOf(item);
    const shape = sizeShapeOf(item) ?? (trustStated && stated ? stated : this.shapeOf(url) ?? stated);
    return { url, shape };
  }

  /** A row with its `art`. A shape it already has is kept while it is about the same picture. */
  withArt(row, options) {
    if (!row || typeof row !== 'object') return row;
    const url = pictureOf(row);
    const own = row.art;
    if (url && SHAPES.has(own?.shape) && (own.url == null || own.url === url)) return { ...row, art: { url, shape: own.shape } };
    return { ...row, art: this.artOf(row, options) };
  }

  #ask(url) {
    if (!this.#measure || this.#asked.has(url)) return;
    const failedAt = this.#failed.get(url);
    if (failedAt !== undefined && this.#clock.now() - failedAt < FAILED_TTL_MS) return;
    if (this.#active >= this.#concurrency && this.#waiting.length >= this.#maxWaiting) return;
    this.#asked.add(url);
    this.#waiting.push(url);
    this.#next();
  }

  #next() {
    while (this.#active < this.#concurrency && this.#waiting.length) {
      this.#active += 1;
      const url = this.#waiting.shift();
      this.#run(url).finally(() => {
        this.#active -= 1;
        this.#asked.delete(url);
        this.#next();
      });
    }
  }

  async #run(url) {
    let shape = null;
    try {
      const size = await this.#measure(url);
      shape = shapeFromSize(size?.width, size?.height);
      if (shape) {
        this.#failed.delete(url);
        this.#store.set(url, shape);
      }
    } catch (error) {
      // Never the address: an outside one can carry its own access key.
      this.#logger.debug?.('content.art.measure_failed', { error: error?.message });
    }
    if (shape) return;
    if (this.#failed.size >= MAX_FAILED) this.#failed.delete(this.#failed.keys().next().value);
    this.#failed.set(url, this.#clock.now());
  }
}

/** Known sizes and stated shapes only: nothing is measured. */
export const plainArtShapes = new ArtShapes();

export default ArtShapes;
