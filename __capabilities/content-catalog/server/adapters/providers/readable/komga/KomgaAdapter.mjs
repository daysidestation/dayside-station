// __backend/src/1_adapters/content/readable/komga/KomgaAdapter.mjs

import { ListableItem } from "../../../../domain/capabilities/Listable.mjs";
import { ReadableItem } from "../../../../domain/capabilities/Readable.mjs";
import { ContentCategory } from "../../../../domain/value-objects/ContentCategory.mjs";
import { normalizeText } from "../../../../domain/services/RelevanceScoringService.mjs";
import { buildRelations, treeNode } from "../../../../domain/media/mediaRelations.mjs";
import { contentFacts } from "../../../guardContentSource.mjs";
import { KomgaClient } from "./KomgaClient.mjs";
import { issueContents } from '#shared/contracts/reading/issueContents.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

/** The catalog's page manifest route for this source (content.mjs: GET /manifest/:source/*). */
const MANIFEST_PATH = '/api/v1/content/manifest/komga';

/** The narrowest width the page proxy keeps. */
const THUMBNAIL_WIDTH = 300;
// Sharp at the height of a screen. Komga's own cover is 300 pixels tall.
const COVER_WIDTH = 800;
/** The cover on a book's own page. Komga's thumbnail is 300 px high, which is a blur there. */
const PAGE_COVER_WIDTHS = Object.freeze([COVER_WIDTH, 1200]);

/** What a book and its series are called, and the shape of their covers (domain/media/describeMedia.mjs). */
const PRINTED = Object.freeze({
  mediaTerms: Object.freeze({ collection: 'series', collections: 'series', unit: 'issue', units: 'issues', parent: 'series', next: 'Next issue' }),
  artShape: 'tall',
});

/** The same for a "one-shot", a file that stands alone: Komga's series of one book around it is never shown. */
const SINGLE = Object.freeze({
  mediaTerms: Object.freeze({ unit: 'document', units: 'documents', next: 'Next' }),
  artShape: 'tall',
});

// Search matches a local index of every series and issue. Komga's own search looks at one title at a time, so the
// name of a magazine and the month of an issue together ("national geographic december 1985") find nothing there.
// Built at boot, reused this long, and an older one answers while the next is read.
const INDEX_TTL_MS = 60 * 60 * 1000;
/** The most rows asked of Komga at once. */
const PAGE_SIZE = 1000;
/** The most series named in one book search: each is a term of one SQL expression, whose depth has a limit. */
const SERIES_PER_SEARCH = 200;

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

/** What a series is called: its title, which can be edited in Komga, before the name of its folder or file. */
const seriesTitle = (series) => series.metadata?.title || series.name;
const bookTitle = (book) => book.metadata?.title || book.name;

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
  /** getItem(id, { strict: true }) answers null only for an item Komga does not have. */
  reportsMissing = true;
  /** getList(id, { strict: true }) throws where it otherwise answers [] for a failure. */
  reportsListFailure = true;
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
  async getItem(id, { strict = false } = {}) {
    try {
      const localId = this.#stripPrefix(id);

      if (localId.startsWith('series:')) {
        const series = await this.#client.getSeriesById(localId.slice('series:'.length));
        if (!series) return null;
        const only = series.oneshot ? await this.#onlyBook(series.id) : null;
        return only ? this.#toReadableItem(only) : this.#toSeriesListable(series);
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
      if (strict) throw err;
      return null;
    }
  }

  /** The book of a one-shot's series, or null. */
  async #onlyBook(seriesId) {
    return (await this.#client.getBooks(seriesId, { size: 1 }))?.content?.[0] ?? null;
  }

  /** A manifest is asked for by a book's id, or by the series address a one-shot was once listed under. */
  async #bookIdOf(localId) {
    const [, seriesId] = localId.match(/^series:([\w-]+)$/) ?? [];
    if (!seriesId) return localId;
    const series = await this.#client.getSeriesById(seriesId);
    return (series?.oneshot && (await this.#onlyBook(seriesId))?.id) || localId;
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
    const bookId = await this.#bookIdOf(this.#stripPrefix(id));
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
      title: bookTitle(book) || `Book ${bookId}`,
      ...(book.seriesTitle && !book.oneshot ? { series: book.seriesTitle } : {}),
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
   * @param {{strict?: boolean}} [opts] - `strict`: throw a failure in place of []
   * @returns {Promise<ListableItem[]>}
   */
  async getList(id, { strict = false } = {}) {
    try {
      const localId = this.#stripPrefix(id);

      // Empty = list all libraries
      if (!localId) {
        const libraries = await this.#client.getLibraries();
        return libraries.map(lib => this.#toLibraryListable(lib));
      }

      // Library contents (series, and single items as themselves)
      if (localId.startsWith('lib:')) {
        const libraryId = localId.replace('lib:', '');
        const rows = await allRows((page) => this.#client.getSeries(libraryId, page));
        return this.#listed(rows, () => allRows((page) => this.#client.findBooks({
          allOf: [{ libraryId: { operator: 'is', value: libraryId } }, { oneShot: { operator: 'isTrue' } }],
        }, page)));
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
      if (strict) throw err;
      return [];
    }
  }

  /**
   * One page of a library or a series, cut by Komga. Null when Komga does not page this list, or cannot cut it here:
   * the caller then reads the whole list. A page of a library with single items takes one more request for their books.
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
      const rows = result.content || [];
      return {
        items: kind === 'lib' ? await this.#listed(rows, (ids) => this.#booksInSeries(ids)) : rows.map((row) => this.#toBookListable(row)),
        total: result.totalElements,
      };
    } catch (error) {
      this.#logger.warn?.('komga.list_page.failed', { id, error: error.message });
      return null;
    }
  }

  /**
   * Series rows as they are shown: a series as itself, a one-shot as its book. The rows do not name the book, so
   * `readBooks` gets them all together. A one-shot whose book cannot be found keeps its series address, which opens it.
   * @param {Object[]} rows
   * @param {(seriesIds: string[]) => Promise<Object[]>} readBooks
   */
  async #listed(rows, readBooks) {
    const singles = rows.filter((row) => row.oneshot).map((row) => row.id);
    let books = [];
    if (singles.length > 0) {
      try {
        books = await readBooks(singles);
      } catch (error) {
        this.#logger.warn?.('komga.single_items.failed', { count: singles.length, error: error.message });
      }
    }
    const bySeries = new Map(books.map((book) => [book.seriesId, book]));
    return rows.map((row) => this.#toSeriesOrSingle(row, bySeries));
  }

  async #booksInSeries(ids) {
    const groups = Array.from({ length: Math.ceil(ids.length / SERIES_PER_SEARCH) }, (_, n) => ids.slice(n * SERIES_PER_SEARCH, (n + 1) * SERIES_PER_SEARCH));
    const pages = await Promise.all(groups.map((group) => this.#client.findBooks(
      { anyOf: group.map((value) => ({ seriesId: { operator: 'is', value } })) }, { size: group.length })));
    return pages.flatMap((page) => page?.content || []);
  }

  #toSeriesOrSingle(series, bySeries) {
    const book = series.oneshot ? bySeries.get(series.id) : null;
    return book ? this.#toBookListable(book) : this.#toSeriesListable(series);
  }

  /**
   * Facts for content limits. A single item names no series as its parent, yet a rule that names the address it was
   * once listed under still holds for it.
   * @param {Object[]} items
   * @returns {Map<Object, {labels: string[], lineage: string[]}>}
   */
  contentFactsFor(items) {
    return new Map(items.map((item) => {
      const { labels = [], lineage } = contentFacts(item, 'komga');
      const seriesId = item?.metadata?.seriesId;
      return [item, { labels, lineage: seriesId ? [...lineage, `komga:series:${seriesId}`] : lineage }];
    }));
  }

  /** What a search can ask of Komga (ContentQueryService). */
  getSearchCapabilities() {
    return { canonical: ['text'], specific: ['libraryId', 'komga.libraryId'] };
  }

  /**
   * Series, single items and issues in which every word is found, in the issue's own title or its series'. Series and
   * single items first, then issues whose own title has the words, then the rest, the newest first. Without words, the
   * series and single items of the libraries asked for.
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
    const singles = new Map(books.filter((book) => book.oneshot).map((book) => [book.seriesId, book]));
    const issues = books.filter((book) => !book.oneshot).map((book) => ({
      item: this.#toBookListable(book),
      libraryId: book.libraryId,
      title: normalizeText(bookTitle(book)),
      series: normalizeText(book.seriesTitle),
      order: book.metadata?.numberSort ?? book.number ?? 0,
    }));
    return {
      // A single item is here once, as itself, and not among the issues.
      series: series.map((entry) => {
        const item = this.#toSeriesOrSingle(entry, singles);
        return { item, libraryId: entry.libraryId, title: normalizeText(item.title) };
      }),
      // Issues are numbered in the order they came out.
      issues: issues.sort((a, b) => b.order - a.order),
      builtAt: Date.now(),
    };
  }

  /** Pages to read, whatever the type. */
  plays() { return false; }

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
   * Returns the books of the same series. A single item has none. A read that fails throws: it says nothing of the series.
   * @param {string} compoundId - e.g. "komga:abc123"
   * @returns {Promise<{parent: Object|null, items: Array}>}
   */
  async resolveSiblings(compoundId) {
    const book = await this.#client.getBook(this.#stripPrefix(compoundId));
    if (!book?.seriesId || book.oneshot) return { parent: null, items: [] };

    const rows = await allRows((page) => this.#client.getBooks(book.seriesId, page));
    const items = rows.map(b => this.#toBookListable(b));
    return { parent: { id: `komga:series:${book.seriesId}`, title: book.seriesTitle || 'Series' }, items };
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
      title: bookTitle(book),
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
        ...this.#standingOf(book),
        ...(book.oneshot ? {} : { number: metadata.number }),
        releaseDate: metadata.releaseDate,
        publisher: metadata.publisher,
        ...(media.pagesCount > 0 ? { pageCount: media.pagesCount } : {}),
        artSizes: PAGE_COVER_WIDTHS.map((width) => ({ width, url: `${this.#sizedPageUrl(book.id, 1)}?w=${width}` })),
        completed: readProgress.completed || false,
        // The format the play and info answers name, so the browser picks the paged reader.
        contentFormat: 'readable_paged'
      }
    });
  }

  /**
   * What a book is (an issue of its series, or a document that stands alone), with Komga's summary and tags under the
   * names a Plex item has them by.
   */
  #standingOf(book) {
    const { summary, tags } = book.metadata || {};
    return {
      ...(book.oneshot ? { ...SINGLE, type: 'document' } : { ...PRINTED, type: 'issue', ...this.#seriesOf(book) }),
      // Which library and series hold it, for a role's content limits (contentFactsFor).
      ...(book.libraryId ? { libraryId: book.libraryId } : {}),
      ...(book.seriesId ? { seriesId: book.seriesId } : {}),
      ...(summary ? { summary } : {}),
      ...(tags?.length ? { labels: [...tags] } : {}),
    };
  }

  /** The series a book is in, under the names every item says its parent by. */
  #seriesOf(book) {
    if (!book.seriesId) return {};
    const id = `komga:series:${book.seriesId}`;
    return {
      parentId: id, parentType: 'series', ...(book.seriesTitle ? { parentTitle: book.seriesTitle } : {}),
      relations: buildRelations({ tree: [treeNode('parent', 'series', { id, title: book.seriesTitle })] }),
    };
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
      title: seriesTitle(series),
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
      title: bookTitle(book),
      itemType: 'leaf',
      mediaType: DOCUMENT,
      thumbnail: this.#thumbnailUrl(book.id),
      metadata: {
        ...this.#standingOf(book),
        category: book.oneshot ? ContentCategory.MEDIA : ContentCategory.EPISODE,
        contentFormat: 'readable_paged',
        format: this.#normalizeFormat(media.mediaProfile),
        pageCount: media.pagesCount,
        readingDirection: this.#normalizeDirection(metadata.readingDirection)
      }
    });
  }
}

export default KomgaAdapter;
