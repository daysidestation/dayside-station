// __backend/src/1_adapters/content/readable/komga/KomgaAdapter.mjs

import { ListableItem } from "../../../../domain/capabilities/Listable.mjs";
import { ReadableItem } from "../../../../domain/capabilities/Readable.mjs";
import { ContentCategory } from "../../../../domain/value-objects/ContentCategory.mjs";
import { normalizeText } from "../../../../domain/services/RelevanceScoringService.mjs";
import { KomgaClient } from "./KomgaClient.mjs";
import { issueContents } from '#shared/contracts/reading/issueContents.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

/** The catalog's page manifest route for this source (content.mjs: GET /manifest/:source/*). */
const MANIFEST_PATH = '/api/v1/content/manifest/komga';

/** The narrowest width the page proxy keeps. */
const THUMBNAIL_WIDTH = 300;
// Sharp at the height of a screen. Komga's own cover is 300 pixels tall.
const COVER_WIDTH = 800;

/** What a book and its series are called, and the shape of their covers (domain/media/describeMedia.mjs). */
const PRINTED = Object.freeze({
  mediaTerms: Object.freeze({ collection: 'series', collections: 'series', unit: 'issue', units: 'issues', parent: 'series', next: 'Next issue' }),
  artShape: 'tall',
});

// Search matches a local index of every series and issue. Komga's own search looks at one title at a time, so the
// name of a magazine and the month of an issue together ("national geographic december 1985") find nothing there.
// Built at boot, reused this long, and an older one answers while the next is read.
const INDEX_TTL_MS = 60 * 60 * 1000;
/** The most rows asked of Komga at once. */
const PAGE_SIZE = 1000;

/** What a screen needs to show any of this: it is read, never heard or watched (Listable `mediaType`). */
const DOCUMENT = 'document';

/** Every row of a paged Komga list. */
async function allRows(readPage) {
  const rows = [];
  for (let page = 0; ; page++) {
    const content = (await readPage({ page, size: PAGE_SIZE }))?.content || [];
    rows.push(...content);
    if (content.length < PAGE_SIZE) return rows;
  }
}

const isSize = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

const unusable = (message, bookId) => new InfrastructureError(message, {
  code: 'KOMGA_PAGES_UNUSABLE',
  bookId
});

/**
 * Komga content source adapter.
 * Implements IContentSource for accessing Komga comic/manga server.
 */
export class KomgaAdapter {
  #client;
  #proxyPath;
  #readContents;
  #logger;
  /** { series, issues, builtAt } of the last good read, and the read in flight. */
  #index = null;
  #indexing = null;

  /**
   * @param {Object} config
   * @param {string} config.host - Komga server URL
   * @param {string} config.apiKey - Komga API key
   * @param {string} [config.proxyPath] - Proxy path for URLs (default: '/api/v1/proxy/komga')
   * @param {Object} deps
   * @param {Object} deps.httpClient - HttpClient instance
   * @param {(bookId: string) => Object|null} [deps.readContents] - The contents file of an issue, when there is one
   * @param {Object} [deps.logger=console]
   */
  constructor(config, deps = {}) {
    if (!config.host) {
      throw new InfrastructureError('KomgaAdapter requires host', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'host'
      });
    }
    if (!config.apiKey) {
      throw new InfrastructureError('KomgaAdapter requires apiKey', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'apiKey'
      });
    }

    this.#client = new KomgaClient(config, deps);
    this.#proxyPath = config.proxyPath || '/api/v1/proxy/komga';
    this.#readContents = deps.readContents || (() => null);
    this.#logger = deps.logger || console;
  }

  /** @returns {string} */
  get source() {
    return 'komga';
  }

  /** @returns {Array<{prefix: string}>} */
  get prefixes() {
    return [{ prefix: 'komga' }];
  }

  /**
   * Strip source prefix from ID
   * @param {string} id
   * @returns {string}
   */
  #stripPrefix(id) {
    return String(id || '').replace(/^komga:/, '');
  }

  /**
   * Build thumbnail URL for a book
   * @param {string} bookId
   * @returns {string}
   */
  #thumbnailUrl(bookId) {
    return `${this.#proxyPath}/api/v1/books/${bookId}/thumbnail`;
  }

  /**
   * Build thumbnail URL for a series
   * @param {string} seriesId
   * @returns {string}
   */
  #seriesThumbnailUrl(seriesId) {
    return `${this.#proxyPath}/api/v1/series/${seriesId}/thumbnail`;
  }

  /**
   * Build thumbnail URL for a library
   * @param {string} libraryId
   * @returns {string}
   */
  #libraryThumbnailUrl(libraryId) {
    return `${this.#proxyPath}/api/v1/libraries/${libraryId}/thumbnail`;
  }

  /**
   * Create function to generate page URLs for a book
   * Pages are 0-indexed internally but Komga uses 1-indexed
   * @param {string} bookId
   * @returns {Function}
   */
  #createGetPageUrl(bookId) {
    return (page) => `${this.#proxyPath}/api/v1/books/${bookId}/pages/${page + 1}`;
  }

  /**
   * Where the reader fetches a book's page manifest.
   * @param {string} bookId
   * @returns {string}
   */
  #manifestUrl(bookId) {
    return `${MANIFEST_PATH}/${encodeURIComponent(bookId)}`;
  }

  /**
   * One page image, resized by the proxy (it takes an optional ?w=<pixels>).
   * @param {string} bookId
   * @param {number} pageNumber - Komga's 1-based page number
   * @returns {string}
   */
  #sizedPageUrl(bookId, pageNumber) {
    return `${this.#proxyPath}/page/${encodeURIComponent(bookId)}/${pageNumber}`;
  }

  /**
   * The articles of an issue. A reader opens without them, so a contents file that cannot be read is no failure.
   */
  #contents(bookId, totalPages) {
    try {
      return issueContents(this.#readContents(bookId), totalPages);
    } catch {
      return [];
    }
  }

  /**
   * Normalize format from Komga media profile
   * @param {string} mediaProfile - CBZ, CBR, PDF, etc.
   * @returns {string}
   */
  #normalizeFormat(mediaProfile) {
    return (mediaProfile || 'unknown').toLowerCase();
  }

  /**
   * Normalize reading direction from Komga format
   * @param {string} direction - RIGHT_TO_LEFT, LEFT_TO_RIGHT, etc.
   * @returns {string}
   */
  #normalizeDirection(direction) {
    const map = {
      'RIGHT_TO_LEFT': 'rtl',
      'LEFT_TO_RIGHT': 'ltr',
      'VERTICAL': 'ttb',
      'WEBTOON': 'ttb'
    };
    return map[direction] || 'ltr';
  }

  /**
   * Get single item by ID
   * @param {string} id - Compound ID (komga:book-123, komga:series:abc or komga:lib:abc)
   * @returns {Promise<ReadableItem|ListableItem|null>}
   */
  async getItem(id) {
    try {
      const localId = this.#stripPrefix(id);

      if (localId.startsWith('series:')) {
        const series = await this.#client.getSeriesById(localId.slice('series:'.length));
        return series ? this.#toSeriesListable(series) : null;
      }
      if (localId.startsWith('lib:')) {
        const library = (await this.#client.getLibraries()).find((entry) => entry.id === localId.slice('lib:'.length));
        return library ? this.#toLibraryListable(library) : null;
      }

      // Handle book ID directly (no prefix)
      const book = await this.#client.getBook(localId);
      if (!book) return null;

      return this.#toReadableItem(book);
    } catch (err) {
      console.error('[KomgaAdapter] getItem error:', err.message);
      return null;
    }
  }

  /**
   * The page manifest of a book (#shared/contracts/reading/pageManifest.mjs).
   *
   * Throws when Komga cannot be read or lists no usable pages: the caller
   * answers an error, and a reader never gets a manifest Komga did not give.
   *
   * @param {string} id - Compound ID (komga:book-123) or the bare book ID
   * @returns {Promise<Object>}
   */
  async getPageManifest(id) {
    const bookId = this.#stripPrefix(id);
    // The id becomes part of a Komga address.
    if (!/^[\w-]+$/.test(bookId)) throw unusable('Not a Komga book id', bookId);
    const [book, listed] = await Promise.all([
      this.#client.getBook(bookId),
      this.#client.getBookPages(bookId),
    ]);
    if (!book) throw unusable('Komga returned no book', bookId);
    if (!Array.isArray(listed) || listed.length === 0) throw unusable('Komga listed no pages', bookId);

    const numbers = new Set();
    for (const page of listed) {
      if (!Number.isSafeInteger(page?.number) || page.number < 1 || numbers.has(page.number)) {
        throw unusable('Komga listed a page without a usable number', bookId);
      }
      numbers.add(page.number);
    }
    const ordered = [...listed].sort((a, b) => a.number - b.number);
    const total = ordered.length;
    const direction = this.#normalizeDirection(book.metadata?.readingDirection);
    const contents = this.#contents(bookId, total);

    return {
      title: book.metadata?.title || book.name || `Book ${bookId}`,
      ...(book.seriesTitle ? { series: book.seriesTitle } : {}),
      cover: `${this.#sizedPageUrl(bookId, ordered[0].number)}?w=${COVER_WIDTH}`,
      ...(contents.length > 0 ? { contents } : {}),
      totalPages: total,
      // The manifest knows two directions; a vertical strip turns its pages left to right.
      readingDirection: direction === 'rtl' ? 'rtl' : 'ltr',
      pages: ordered.map((page, offset) => ({
        index: offset + 1,
        url: this.#sizedPageUrl(bookId, page.number),
        thumbnail: `${this.#sizedPageUrl(bookId, page.number)}?w=${THUMBNAIL_WIDTH}`,
        ...(isSize(page.width) && isSize(page.height) ? { width: page.width, height: page.height } : {}),
        label: `Page ${offset + 1}`,
        description: `Scanned page ${offset + 1} of ${total}`,
      })),
      credits: [],
    };
  }

  /**
   * Get list of items
   * @param {string} id - Empty for libraries, lib:xyz for series, series:xyz for books
   * @returns {Promise<ListableItem[]>}
   */
  async getList(id) {
    try {
      const localId = this.#stripPrefix(id);

      // Empty = list all libraries
      if (!localId) {
        const libraries = await this.#client.getLibraries();
        return libraries.map(lib => this.#toLibraryListable(lib));
      }

      // Library contents (series)
      if (localId.startsWith('lib:')) {
        const libraryId = localId.replace('lib:', '');
        const rows = await allRows((page) => this.#client.getSeries(libraryId, page));
        return rows.map(series => this.#toSeriesListable(series));
      }

      // Series contents (books)
      if (localId.startsWith('series:')) {
        const seriesId = localId.replace('series:', '');
        const rows = await allRows((page) => this.#client.getBooks(seriesId, page));
        return rows.map(book => this.#toBookListable(book));
      }

      return [];
    } catch (err) {
      console.error('[KomgaAdapter] getList error:', err.message);
      return [];
    }
  }

  /**
   * One page of a library or a series, cut by Komga. Null when Komga does not page this list, or cannot cut it here:
   * the caller then reads the whole list.
   * @param {string} id
   * @param {{skip: number, take: number}} page
   * @returns {Promise<{items: ListableItem[], total: number}|null>}
   */
  async getListPage(id, { skip, take } = {}) {
    const [, kind, localId] = this.#stripPrefix(id).match(/^(lib|series):(.+)$/) ?? [];
    if (!kind || !Number.isInteger(skip) || !Number.isInteger(take) || skip < 0 || take < 1 || take > PAGE_SIZE || skip % take) return null;
    const at = { page: skip / take, size: take };
    try {
      const result = kind === 'lib' ? await this.#client.getSeries(localId, at) : await this.#client.getBooks(localId, at);
      if (!Number.isInteger(result?.totalElements)) return null;
      return {
        items: (result.content || []).map((row) => (kind === 'lib' ? this.#toSeriesListable(row) : this.#toBookListable(row))),
        total: result.totalElements,
      };
    } catch (error) {
      this.#logger.warn?.('komga.list_page.failed', { id, error: error.message });
      return null;
    }
  }

  /** What a search can ask of Komga (ContentQueryService). */
  getSearchCapabilities() {
    return { canonical: ['text'], specific: ['libraryId', 'komga.libraryId'] };
  }

  /**
   * Series and issues in which every word is found, in the issue's own title or its series'. Series first, then issues
   * whose own title has the words, then the rest, the newest first. Without words, the series of the libraries asked for.
   * @param {{text?: string, take?: number, skip?: number, libraryId?: string, 'komga.libraryId'?: string}} query
   *   A library ID, or several with commas
   * @returns {Promise<{items: ListableItem[], total: number}>}
   */
  async search(query = {}) {
    const { take = 20, skip = 0 } = query;
    const words = normalizeText(query.text).split(' ').filter(Boolean);
    const libraries = String(query['komga.libraryId'] || query.libraryId || '').split(',').map((id) => id.trim()).filter(Boolean);
    const index = await this.#searchIndex();
    const has = (text) => words.every((word) => text.includes(word));
    const allowed = ({ libraryId }) => libraries.length === 0 || libraries.includes(libraryId);

    const series = index.series.filter((entry) => allowed(entry) && has(entry.title));
    const issues = words.length === 0 ? [] : index.issues.filter((entry) => allowed(entry) && has(`${entry.series} ${entry.title}`));
    const own = issues.filter((entry) => has(entry.title));
    const found = [...series, ...own, ...issues.filter((entry) => !own.includes(entry))];
    return { items: found.slice(skip, skip + take).map(({ item }) => item), total: found.length };
  }

  /**
   * Read the search index ahead of the first search (called at boot, not awaited).
   * @returns {Promise<{entries: number}>}
   */
  async prepareSearch() {
    const { series, issues } = await this.#searchIndex();
    return { entries: series.length + issues.length };
  }

  /** The search index. The first is waited for; after that an old one answers while the next is read. */
  #searchIndex() {
    if (this.#index && Date.now() - this.#index.builtAt < INDEX_TTL_MS) return Promise.resolve(this.#index);
    if (!this.#indexing) {
      this.#indexing = this.#readIndex()
        .then((index) => { this.#index = index; return index; })
        .finally(() => { this.#indexing = null; });
      this.#indexing.catch((error) => this.#logger.warn?.('komga.search_index.failed', { error: error.message }));
    }
    return this.#index ? Promise.resolve(this.#index) : this.#indexing;
  }

  async #readIndex() {
    const series = await allRows((page) => this.#client.getAllSeries(page));
    const books = await allRows((page) => this.#client.getAllBooks(page));
    const issues = books.map((book) => ({
      item: this.#toBookListable(book),
      libraryId: book.libraryId,
      title: normalizeText(book.metadata?.title || book.name),
      series: normalizeText(book.seriesTitle),
      order: book.metadata?.numberSort ?? book.number ?? 0,
    }));
    return {
      series: series.map((entry) => ({ item: this.#toSeriesListable(entry), libraryId: entry.libraryId, title: normalizeText(entry.name) })),
      // Issues are numbered in the order they came out.
      issues: issues.sort((a, b) => b.order - a.order),
      builtAt: Date.now(),
    };
  }

  /**
   * Resolve to playable items - returns empty array for readable content
   * @param {string} id
   * @returns {Promise<Array>}
   */
  async resolvePlayables(id) {
    // Komga content is readable, not playable
    return [];
  }

  /**
   * Resolve to readable items
   * @param {string} id - Book ID
   * @returns {Promise<ReadableItem[]>}
   */
  async resolveReadables(id) {
    try {
      const item = await this.getItem(id);
      if (!item) return [];
      return [item];
    } catch (err) {
      console.error('[KomgaAdapter] resolveReadables error:', err.message);
      return [];
    }
  }

  /**
   * Resolve parent + siblings for an item.
   * Returns sibling books in the same series, or sibling series in the same library.
   * @param {string} compoundId - e.g. "komga:abc123"
   * @returns {Promise<{parent: Object|null, items: Array}>}
   */
  async resolveSiblings(compoundId) {
    try {
      const localId = this.#stripPrefix(compoundId);
      const book = await this.#client.getBook(localId);
      if (!book?.seriesId) return { parent: null, items: [] };

      const rows = await allRows((page) => this.#client.getBooks(book.seriesId, page));
      const items = rows.map(b => this.#toBookListable(b));
      return { parent: { id: `komga:series:${book.seriesId}`, title: book.seriesTitle || 'Series' }, items };
    } catch {
      return { parent: null, items: [] };
    }
  }

  /**
   * Get storage path for progress persistence
   * @returns {Promise<string>}
   */
  async getStoragePath() {
    return 'komga';
  }

  /**
   * Convert Komga book to ReadableItem
   * @param {Object} book
   * @returns {ReadableItem}
   */
  #toReadableItem(book) {
    const metadata = book.metadata || {};
    const media = book.media || {};
    const readProgress = book.readProgress || {};

    return new ReadableItem({
      id: `komga:${book.id}`,
      source: 'komga',
      title: metadata.title || book.name,
      contentType: 'paged',
      mediaType: DOCUMENT,
      format: this.#normalizeFormat(media.mediaProfile),
      totalPages: media.pagesCount || 0,
      pageLayout: 'single',
      readingDirection: this.#normalizeDirection(metadata.readingDirection),
      _getPageUrl: this.#createGetPageUrl(book.id),
      manifestUrl: this.#manifestUrl(book.id),
      resumable: true,
      resumePosition: readProgress.page || null,
      thumbnail: this.#thumbnailUrl(book.id),
      description: metadata.summary || null,
      metadata: {
        ...PRINTED,
        type: 'issue',
        ...this.#seriesOf(book),
        seriesId: book.seriesId,
        number: metadata.number,
        releaseDate: metadata.releaseDate,
        publisher: metadata.publisher,
        completed: readProgress.completed || false,
        // The format the play and info answers name, so the browser picks the paged reader.
        contentFormat: 'readable_paged'
      }
    });
  }

  /** The series a book is in, under the names every item says its parent by. */
  #seriesOf(book) {
    if (!book.seriesId) return {};
    return { parentId: `komga:series:${book.seriesId}`, parentType: 'series', ...(book.seriesTitle ? { parentTitle: book.seriesTitle } : {}) };
  }

  /**
   * Convert Komga library to ListableItem
   * @param {Object} library
   * @returns {ListableItem}
   */
  #toLibraryListable(library) {
    return new ListableItem({
      id: `komga:lib:${library.id}`,
      source: 'komga',
      title: library.name,
      itemType: 'container',
      mediaType: DOCUMENT,
      thumbnail: this.#libraryThumbnailUrl(library.id),
      metadata: {
        type: 'library',
        root: library.root
      }
    });
  }

  /**
   * Convert Komga series to ListableItem
   * @param {Object} series
   * @returns {ListableItem}
   */
  #toSeriesListable(series) {
    return new ListableItem({
      id: `komga:series:${series.id}`,
      source: 'komga',
      title: series.name,
      itemType: 'container',
      mediaType: DOCUMENT,
      childCount: series.booksCount || 0,
      thumbnail: this.#seriesThumbnailUrl(series.id),
      metadata: {
        ...PRINTED,
        type: 'series',
        category: ContentCategory.SERIES,
        libraryId: series.libraryId
      }
    });
  }

  /**
   * Convert Komga book to ListableItem (for browse view)
   * @param {Object} book
   * @returns {ListableItem}
   */
  #toBookListable(book) {
    const metadata = book.metadata || {};
    const media = book.media || {};

    return new ListableItem({
      id: `komga:${book.id}`,
      source: 'komga',
      title: metadata.title || book.name,
      itemType: 'leaf',
      mediaType: DOCUMENT,
      thumbnail: this.#thumbnailUrl(book.id),
      metadata: {
        ...PRINTED,
        type: 'issue',
        category: ContentCategory.EPISODE,
        contentFormat: 'readable_paged',
        ...this.#seriesOf(book),
        format: this.#normalizeFormat(media.mediaProfile),
        pageCount: media.pagesCount,
        readingDirection: this.#normalizeDirection(metadata.readingDirection)
      }
    });
  }
}

export default KomgaAdapter;
