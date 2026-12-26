/** The narrowest rung, for a grid of pages. The source draws these itself, far faster than a whole page. */
export const THUMBNAIL_WIDTH = 300;
// The source draws each from the document in about two seconds, and stalls when asked for dozens.
const THUMBNAILS_AT_ONCE = 2;
/** Widths a page is rendered at. A request snaps up to the next rung. */
export const PAGE_WIDTH_LADDER = Object.freeze([THUMBNAIL_WIDTH, 800, 1200, 1800, 2600]);

/** The rung for a requested width, or null when only the original will do. */
export function snapPageWidth(width) {
  return PAGE_WIDTH_LADDER.find((rung) => rung >= width) ?? null;
}

const WHOLE_NUMBER = /^[1-9]\d*$/;
const wholeNumber = (value) => (typeof value === 'string' || typeof value === 'number')
  && WHOLE_NUMBER.test(String(value)) ? Number(value) : null;
// A page must be a raster image. An SVG here is a placeholder or an error body.
const isRaster = (contentType) => /^image\//i.test(contentType || '') && !/^image\/svg/i.test(contentType);

/**
 * One page of a book at the size a screen needs.
 *
 * Cache/source/render orchestration: a ladder rendition is cached per book, page
 * and width; the original is streamed from the source and never cached. A page
 * that does not exist and a source that failed are reported as such, so the
 * caller can answer with an error status.
 *
 * get({ id, page, width? }) ->
 *   { kind: 'hit', width, resource } | { kind: 'miss', width, artifact }
 *   | { kind: 'original', contentType, contentLength, open }
 *   | { kind: 'invalid' } | { kind: 'unconfigured' } | { kind: 'not_found' } | { kind: 'upstream_failed' }
 */
export class PageRenditionService {
  #cache;
  #source;
  #render;
  #logger;
  // Renderings under way, by book, page and width: a second screen on the page waits for the first one's.
  #underway = new Map();
  // Thumbnails being asked of the source, and those waiting: a grid asks for dozens at once.
  #thumbnails = 0;
  #waiting = [];
  // The tail of the queue: pages are drawn one at a time.
  #drawing = Promise.resolve();

  constructor({ cache, source, render, logger = console } = {}) {
    if (!cache || typeof cache.findPageRendition !== 'function' || typeof cache.storePageRendition !== 'function') {
      throw new Error('PageRenditionService requires cache');
    }
    if (!source || typeof source.pageCount !== 'function' || typeof source.openPage !== 'function') {
      throw new Error('PageRenditionService requires source');
    }
    if (typeof render !== 'function') throw new Error('PageRenditionService requires render');
    this.#cache = cache;
    this.#source = source;
    this.#render = render;
    this.#logger = logger;
  }

  async get({ id, page, width } = {}) {
    const pageNumber = wholeNumber(page);
    const absent = width === undefined || width === null || width === '';
    const requested = absent ? null : wholeNumber(width);
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || pageNumber === null || (!absent && requested === null)) {
      return { kind: 'invalid' };
    }
    const rung = requested === null ? null : snapPageWidth(requested);
    const renditionId = { bookId: id, page: pageNumber, width: rung };

    if (rung === null) return this.#fetch(renditionId);
    const key = `${id}/${pageNumber}/${rung}`;
    if (!this.#underway.has(key)) {
      const work = (async () => {
        const cached = await this.#cache.findPageRendition(renditionId);
        return cached ? { kind: 'hit', width: rung, resource: cached } : this.#fetch(renditionId);
      })();
      this.#underway.set(key, work);
      work.finally(() => this.#underway.delete(key)).catch(() => {});
    }
    return this.#underway.get(key);
  }

  async #inTurn(ask) {
    if (this.#thumbnails >= THUMBNAILS_AT_ONCE) await new Promise((resolve) => { this.#waiting.push(resolve); });
    else this.#thumbnails += 1;
    try {
      return await ask();
    } finally {
      // The place goes to the next in line, or is given up.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#thumbnails -= 1;
    }
  }

  #draw(image, width) {
    const drawn = this.#drawing.then(() => this.#render(image, width));
    this.#drawing = drawn.catch(() => {});
    return drawn;
  }

  async #fetch(renditionId) {
    const { bookId: id, page: pageNumber, width: rung } = renditionId;
    let found;
    try {
      const book = await this.#source.pageCount(id);
      if (book.kind === 'unconfigured' || book.kind === 'not_found') return { kind: book.kind };
      if (book.kind !== 'found') return this.#failed(renditionId, 'page count', book.reason);
      if (pageNumber > book.pageCount) return { kind: 'not_found' };
      found = rung === THUMBNAIL_WIDTH
        ? await this.#inTurn(() => this.#source.openPage(id, pageNumber, { thumbnail: true }))
        : await this.#source.openPage(id, pageNumber);
    } catch (error) {
      return this.#failed(renditionId, 'source', error.message);
    }
    if (found.kind === 'unconfigured' || found.kind === 'not_found') return { kind: found.kind };
    if (found.kind !== 'page') return this.#failed(renditionId, 'page', found.reason);
    if (!isRaster(found.contentType)) {
      return this.#failed(renditionId, 'page', `not an image: ${found.contentType || 'no content type'}`);
    }

    if (rung === null) {
      return {
        kind: 'original',
        contentType: found.contentType,
        contentLength: found.contentLength ?? null,
        open: () => found.open(),
      };
    }

    let artifact;
    try {
      artifact = await this.#draw(await found.read(), rung);
    } catch (error) {
      return this.#failed(renditionId, 'render', error.message);
    }
    try {
      await this.#cache.storePageRendition(renditionId, artifact);
    } catch (error) {
      this.#logger.warn?.('proxy.page-rendition.cacheWrite', { ...renditionId, error: error.message });
    }
    return { kind: 'miss', width: rung, artifact };
  }

  #failed(renditionId, step, reason) {
    this.#logger.warn?.('proxy.page-rendition.failed', { ...renditionId, step, reason: reason ?? null });
    return { kind: 'upstream_failed' };
  }
}

export default PageRenditionService;
