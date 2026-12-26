// tests/isolated/adapter/feed/KomgaFeedAdapter.test.mjs
import { vi } from 'vitest';
import { KomgaFeedAdapter } from "../../../../__app_modules/media/feed/server/adapters/sources/KomgaFeedAdapter.mjs";

// Mock dataService
const mockDataService = {
  content: {
    read: vi.fn().mockReturnValue(null),
    write: vi.fn(),
  },
};

// Shared mock client — hoisted so all tests can use it
const mockClient = {
  host: 'http://localhost:25600',
  getBooks: vi.fn(),
};

describe('KomgaFeedAdapter', () => {
  const logger = { warn: vi.fn(), debug: vi.fn(), error: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    mockDataService.content.read.mockReturnValue(null);
    mockClient.getBooks.mockReset();
  });

  describe('constructor with client', () => {
    test('throws error when client is missing', () => {
      expect(() => new KomgaFeedAdapter({
        apiKey: 'test-key',
        dataService: mockDataService,
      })).toThrow('KomgaFeedAdapter requires client');
    });

    test('accepts client and apiKey without host', () => {
      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });
      expect(adapter.sourceType).toBe('komga');
    });
  });

  describe('fetchItems image URL', () => {
    test('uses composite hero URL pattern', async () => {
      // Mock books list response via client
      mockClient.getBooks.mockResolvedValue({
        content: [{
          id: 'book-abc',
          name: 'Issue 42',
          metadata: { title: 'Issue 42', releaseDate: '2026-01-01' },
          media: { pagesCount: 50 },
        }],
      });

      // Return cached TOC so we skip pdfjs entirely
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc',
        series: 'Test Series',
        issue: 'Issue 42',
        pages: 50,
        articles: [{ title: 'Article One', page: 12 }],
      });

      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });

      const items = await adapter.fetchItems({
        tier: 'library',
        priority: 5,
        params: {
          series: [{ id: 'series-1', label: 'Test Series' }],
          recent_issues: 1,
        },
      }, 'testuser');

      expect(items).toHaveLength(1);
      // Key assertion: image uses composite URL pattern
      expect(items[0].image).toBe('/api/v1/proxy/komga/composite/book-abc/12');
    });

    test('includes imageWidth=1280 and imageHeight=720 for composite hero', async () => {
      // Mock books list response via client
      mockClient.getBooks.mockResolvedValue({
        content: [{
          id: 'book-abc',
          name: 'Issue 42',
          metadata: { title: 'Issue 42', releaseDate: '2026-01-01' },
          media: { pagesCount: 50 },
        }],
      });

      // Return cached TOC so we skip pdfjs entirely
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc',
        series: 'Test Series',
        issue: 'Issue 42',
        pages: 50,
        articles: [{ title: 'Article One', page: 12 }],
      });

      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });

      const items = await adapter.fetchItems({
        tier: 'library',
        priority: 5,
        params: {
          series: [{ id: 'series-1', label: 'Test Series' }],
          recent_issues: 1,
        },
      }, 'testuser');

      expect(items).toHaveLength(1);
      expect(items[0].meta.imageWidth).toBe(1280);
      expect(items[0].meta.imageHeight).toBe(720);
    });
  });

  describe('redflags filter junk bookmark titles', () => {
    test('replaces junk titles with page numbers when all articles match redflags', async () => {
      mockClient.getBooks.mockResolvedValue({
        content: [{
          id: 'book-junk',
          name: 'Issue 5',
          metadata: { title: 'Issue 5', releaseDate: '2026-01-01' },
          media: { pagesCount: 80 },
        }],
      });

      // Cached TOC with junk bookmark titles
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-junk',
        series: 'Dialogue',
        issue: 'Volume51',
        pages: 80,
        articles: [
          { title: '_GoBack', page: 30 },
          { title: '_GoBack', page: 48 },
          { title: '_Hlk523939606', page: 93 },
        ],
      });

      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });

      const items = await adapter.fetchItems({
        tier: 'library',
        priority: 5,
        params: {
          series: [{ id: 'series-1', label: 'Dialogue' }],
          recent_issues: 1,
          redflags: ['^_'],
        },
      }, 'testuser');

      expect(items).toHaveLength(1);
      // Title should be a page reference, not "_GoBack"
      expect(items[0].title).toMatch(/^p\. \d+$/);
    });

    test('keeps good titles when articles do not match redflags', async () => {
      mockClient.getBooks.mockResolvedValue({
        content: [{
          id: 'book-good',
          name: 'Issue 10',
          metadata: { title: 'Issue 10', releaseDate: '2026-01-01' },
          media: { pagesCount: 100 },
        }],
      });

      mockDataService.content.read.mockReturnValue({
        bookId: 'book-good',
        series: 'MIT Sloan',
        issue: 'Spring 2022',
        pages: 100,
        articles: [
          { title: 'How Well-Designed Work Makes Us Smarter', page: 41 },
        ],
      });

      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });

      const items = await adapter.fetchItems({
        tier: 'library',
        priority: 5,
        params: {
          series: [{ id: 'series-1', label: 'MIT Sloan' }],
          recent_issues: 1,
          redflags: ['^_'],
        },
      }, 'testuser');

      expect(items).toHaveLength(1);
      expect(items[0].title).toBe('How Well-Designed Work Makes Us Smarter');
    });

    test('filters junk articles but keeps good ones from mixed TOC', async () => {
      mockClient.getBooks.mockResolvedValue({
        content: [{
          id: 'book-mix',
          name: 'Issue 7',
          metadata: { title: 'Issue 7', releaseDate: '2026-01-01' },
          media: { pagesCount: 60 },
        }],
      });

      mockDataService.content.read.mockReturnValue({
        bookId: 'book-mix',
        series: 'Test',
        issue: 'Issue 7',
        pages: 60,
        articles: [
          { title: '_GoBack', page: 5 },
          { title: 'Real Article Title', page: 20 },
        ],
      });

      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });

      const items = await adapter.fetchItems({
        tier: 'library',
        priority: 5,
        params: {
          series: [{ id: 'series-1', label: 'Test' }],
          recent_issues: 1,
          redflags: ['^_'],
        },
      }, 'testuser');

      expect(items).toHaveLength(1);
      // Should always pick the good article, never the junk one
      expect(items[0].title).toBe('Real Article Title');
    });
  });

  describe('fetchItems delegates to client.getBooks', () => {
    test('calls client.getBooks with correct seriesId, size, and sort', async () => {
      mockClient.getBooks.mockResolvedValue({
        content: [{
          id: 'book-abc',
          name: 'Issue 42',
          metadata: { title: 'Issue 42', releaseDate: '2026-01-01' },
          media: { pagesCount: 50 },
        }],
      });

      // Return cached TOC so we skip pdfjs
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc',
        series: 'Test Series',
        issue: 'Issue 42',
        pages: 50,
        articles: [{ title: 'Article One', page: 12 }],
      });

      const adapter = new KomgaFeedAdapter({
        client: mockClient,
        apiKey: 'test-key',
        dataService: mockDataService,
        logger,
      });

      await adapter.fetchItems({
        tier: 'library',
        priority: 5,
        params: {
          series: [{ id: 'series-1', label: 'Test Series' }],
          recent_issues: 4,
        },
      }, 'testuser');

      expect(mockClient.getBooks).toHaveBeenCalledWith('series-1', {
        size: 4,
        sort: 'metadata.numberSort,desc',
      });
    });
  });

  describe('getDetail page range', () => {
    const toc = {
      bookId: 'book-abc', pages: 128, tocPageOffset: 5,
      articles: [{ title: 'Earlier', page: 114 }, { title: 'Last', page: 120 }],
    };
    const urls = (from, to) => Array.from({ length: to - from + 1 },
      (_, i) => `/api/v1/proxy/komga/api/v1/books/book-abc/pages/${from + i}`);
    const make = () => new KomgaFeedAdapter({ client: mockClient, apiKey: 'k', dataService: mockDataService, logger });

    test('the last article stops at the last PDF page', async () => {
      mockDataService.content.read.mockReturnValue(toc);
      const { sections } = await make().getDetail('book-abc:125', { pageCount: 128 });
      expect(sections[0].data.images.map((i) => i.url)).toEqual(urls(125, 128));
    });

    test('a deep link with no page count uses the contents file', async () => {
      mockDataService.content.read.mockReturnValue(toc);
      const { sections } = await make().getDetail('book-abc:125', {});
      expect(sections[0].data.images.map((i) => i.url)).toEqual(urls(125, 128));
    });

    test('says what to open in the reader: the book, the page and the article range', async () => {
      mockDataService.content.read.mockReturnValue(toc);
      const { sections } = await make().getDetail('book-abc:119', { pageCount: 128 });
      expect(sections[0].data.reading).toEqual({ contentId: 'komga:book-abc', page: 119, range: [119, 124] });
    });

    test('a middle article ends before the next one', async () => {
      mockDataService.content.read.mockReturnValue(toc);
      const { sections } = await make().getDetail('book-abc:119', { pageCount: 128 });
      expect(sections[0].data.images.map((i) => i.url)).toEqual(urls(119, 124));
    });
  });

  describe('located contents files', () => {
    const book = { id: 'book-abc', name: 'Issue 42', metadata: { title: 'Issue 42' }, media: { pagesCount: 128 } };
    const query = { tier: 'library', priority: 5, limit: 5, params: { series: [{ id: 'series-1', label: 'Test Series' }], recent_issues: 1 } };
    const make = () => new KomgaFeedAdapter({ client: mockClient, apiKey: 'k', dataService: mockDataService, logger });
    const urls = (from, to) => Array.from({ length: to - from + 1 },
      (_, i) => `/api/v1/proxy/komga/api/v1/books/book-abc/pages/${from + i}`);

    test('a card uses the PDF page recorded for its article, not the issue offset', async () => {
      mockClient.getBooks.mockResolvedValue({ content: [book] });
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc', pages: 128, tocPageOffset: 5, located: true,
        articles: [{ title: 'Kaziranga', page: 120, pdfPage: 85, verified: true }],
      });
      const items = await make().fetchItems(query, 'testuser');
      expect(items).toHaveLength(1);
      expect(items[0].id).toBe('komga:book-abc:85');
      expect(items[0].image).toBe('/api/v1/proxy/komga/composite/book-abc/85');
      expect(items[0].meta.page).toBe(85);
    });

    test('an article whose page could not be verified is not offered', async () => {
      mockClient.getBooks.mockResolvedValue({ content: [book] });
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc', pages: 128, tocPageOffset: 5, located: true,
        articles: [
          { title: 'Found', page: 20, pdfPage: 25, verified: true },
          { title: 'Lost', page: 120, pdfPage: 125, verified: false },
        ],
      });
      const items = await make().fetchItems(query, 'testuser');
      expect(items.map((i) => i.title)).toEqual(['Found']);
    });

    test('a located file with nothing verified offers no cards', async () => {
      mockClient.getBooks.mockResolvedValue({ content: [book] });
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc', pages: 128, tocPageOffset: 5, located: true,
        articles: [{ title: 'Lost', page: 120, pdfPage: 125, verified: false }],
      });
      expect(await make().fetchItems(query, 'testuser')).toEqual([]);
    });

    test('an article ends one page before the next article\'s PDF page', async () => {
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc', pages: 128, tocPageOffset: 5, located: true,
        articles: [
          { title: 'Kaziranga', page: 120, pdfPage: 85, verified: true },
          { title: 'Next', page: 140, pdfPage: 99, verified: true },
          { title: 'Lost', page: 130, pdfPage: 90, verified: false },
        ],
      });
      const { sections } = await make().getDetail('book-abc:85', { pageCount: 128 });
      expect(sections[0].data.images.map((i) => i.url)).toEqual(urls(85, 98));
    });

    test('a card never points past the end of the PDF', async () => {
      mockClient.getBooks.mockResolvedValue({ content: [book] });
      mockDataService.content.read.mockReturnValue({
        bookId: 'book-abc', pages: 128, tocPageOffset: 5,
        articles: [{ title: 'Past the end', page: 126 }, { title: 'Inside', page: 20 }],
      });
      const items = await make().fetchItems(query, 'testuser');
      expect(items.map((i) => i.title)).toEqual(['Inside']);
    });
  });
});
