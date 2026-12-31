import { vi, describe, test, expect, beforeEach } from 'vitest';
import { KomgaAdapter } from "../../../../__capabilities/content-catalog/server/adapters/providers/readable/komga/KomgaAdapter.mjs";

import { describeMedia } from "../../../../__capabilities/content-catalog/server/domain/media/describeMedia.mjs";
import { validatePageManifest } from '#shared/contracts/reading/pageManifest.mjs';

describe('KomgaAdapter', () => {
  const mockHttpClient = {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn()
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('a magazine is an issue with a tall cover, not a track with a square one', async () => {
    const adapter = new KomgaAdapter({ host: 'http://localhost:25600', apiKey: 'test-key' }, { httpClient: mockHttpClient });
    const book = { id: 'book-1', name: 'August 2010', seriesId: 'series-1', media: { pagesCount: 128, mediaProfile: 'PDF' }, metadata: { number: '17' } };
    mockHttpClient.get.mockResolvedValue({ data: book });
    const open = describeMedia(await adapter.getItem('komga:book-1'));
    expect(open.terms).toMatchObject({ unit: 'issue', ordinal: 'Issue 17', next: 'Next issue' });
    expect(open.art.shape).toBe('tall');

    mockHttpClient.get.mockResolvedValue({ data: { content: [book] } });
    const [listed] = await adapter.getList('komga:series:series-1');
    expect(describeMedia(listed, { context: { index: 2, count: 12 } })).toMatchObject({ terms: { ordinal: 'Issue 2 of 12' }, art: { shape: 'tall' } });

    mockHttpClient.get.mockResolvedValue({ data: { content: [{ id: 'series-1', name: 'Sample Monthly', booksCount: 12 }] } });
    const [series] = await adapter.getList('komga:lib:lib-1');
    expect(describeMedia(series)).toMatchObject({ terms: { collection: 'series', units: 'issues' }, art: { shape: 'tall' } });
  });

  test('a page of an issue names its series, its pages and a cover in sizes a sharp screen can use; a list row keeps the small one', async () => {
    const adapter = new KomgaAdapter({ host: 'http://localhost:25600', apiKey: 'test-key' }, { httpClient: mockHttpClient });
    const book = { id: 'book-1', name: 'August 2010', seriesId: 'series-1', seriesTitle: 'Sample Monthly', media: { pagesCount: 128, mediaProfile: 'PDF' }, metadata: { number: '17' } };
    mockHttpClient.get.mockResolvedValue({ data: book });
    const item = await adapter.getItem('komga:book-1');
    const { art, relations } = describeMedia(item);
    expect(art).toEqual({ url: '/api/v1/proxy/komga/api/v1/books/book-1/thumbnail', shape: 'tall', sizes: [
      { width: 800, url: '/api/v1/proxy/komga/page/book-1/1?w=800' }, { width: 1200, url: '/api/v1/proxy/komga/page/book-1/1?w=1200' },
    ] });
    expect(relations.tree).toEqual([{ role: 'parent', kind: 'series', id: 'komga:series:series-1', title: 'Sample Monthly' }]);
    expect(item.metadata.pageCount).toBe(128);

    mockHttpClient.get.mockResolvedValue({ data: { content: [book] } });
    const [listed] = await adapter.getList('komga:series:series-1');
    expect(describeMedia(listed).art).not.toHaveProperty('sizes');
  });

  describe('constructor', () => {
    test('has correct source and prefixes', () => {
      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );
      expect(adapter.source).toBe('komga');
      expect(adapter.prefixes).toContainEqual({ prefix: 'komga' });
    });

    test('throws error when host is missing', () => {
      expect(() => new KomgaAdapter({}, { httpClient: mockHttpClient }))
        .toThrow('KomgaAdapter requires host');
    });
  });

  describe('getItem', () => {
    test('returns ReadableItem for book', async () => {
      mockHttpClient.get.mockResolvedValue({
        data: {
          id: 'book-123',
          name: 'Chapter 1',
          seriesId: 'series-1',
          media: {
            pagesCount: 24,
            mediaType: 'application/zip',
            mediaProfile: 'CBZ'
          },
          metadata: {
            title: 'Chapter 1 - The Beginning',
            summary: 'A great start',
            readingDirection: 'RIGHT_TO_LEFT'
          },
          readProgress: {
            page: 5,
            completed: false
          }
        }
      });

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.getItem('komga:book-123');

      expect(result.id).toBe('komga:book-123');
      expect(result.source).toBe('komga');
      expect(result.title).toBe('Chapter 1 - The Beginning');
      expect(result.contentType).toBe('paged');
      expect(result.format).toBe('cbz');
      expect(result.totalPages).toBe(24);
      expect(result.readingDirection).toBe('rtl');
      expect(result.resumePosition).toBe(5);
      expect(result.thumbnail).toBe('/api/v1/proxy/komga/api/v1/books/book-123/thumbnail');
      expect(result.isReadable()).toBe(true);
    });

    test('returns null for non-existent book', async () => {
      mockHttpClient.get.mockRejectedValue(new Error('Not found'));

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.getItem('komga:not-found');
      expect(result).toBeNull();
    });
  });

  describe('getList', () => {
    test('returns libraries when id is empty', async () => {
      mockHttpClient.get.mockResolvedValue({
        data: [
          { id: 'lib-1', name: 'Comics', root: '/comics' },
          { id: 'lib-2', name: 'Manga', root: '/manga' }
        ]
      });

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.getList('');

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('komga:lib:lib-1');
      expect(result[0].title).toBe('Comics');
      expect(result[0].itemType).toBe('container');
      expect(result[1].id).toBe('komga:lib:lib-2');
      expect(result[1].title).toBe('Manga');
    });

    test('returns series for library id', async () => {
      mockHttpClient.get.mockResolvedValue({
        data: {
          content: [
            { id: 'series-1', name: 'One Piece', booksCount: 100 },
            { id: 'series-2', name: 'Naruto', booksCount: 72 }
          ],
          totalElements: 2
        }
      });

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.getList('komga:lib:lib-1');

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('komga:series:series-1');
      expect(result[0].title).toBe('One Piece');
      expect(result[0].itemType).toBe('container');
      expect(result[0].childCount).toBe(100);
      expect(result[1].id).toBe('komga:series:series-2');
      expect(result[1].title).toBe('Naruto');
    });

    test('returns books for series id', async () => {
      mockHttpClient.get.mockResolvedValue({
        data: {
          content: [
            {
              id: 'book-1',
              name: 'Chapter 1',
              media: { pagesCount: 24, mediaProfile: 'CBZ' },
              metadata: { title: 'Chapter 1', readingDirection: 'LEFT_TO_RIGHT' }
            },
            {
              id: 'book-2',
              name: 'Chapter 2',
              media: { pagesCount: 22, mediaProfile: 'CBZ' },
              metadata: { title: 'Chapter 2', readingDirection: 'LEFT_TO_RIGHT' }
            }
          ],
          totalElements: 2
        }
      });

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.getList('komga:series:series-1');

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('komga:book-1');
      expect(result[0].title).toBe('Chapter 1');
      expect(result[0].itemType).toBe('leaf');
      expect(result[1].id).toBe('komga:book-2');
      expect(result[1].title).toBe('Chapter 2');
    });
  });

  describe('resolveReadables', () => {
    test('returns ReadableItem array for book', async () => {
      mockHttpClient.get.mockResolvedValue({
        data: {
          id: 'book-123',
          name: 'Chapter 1',
          media: { pagesCount: 24, mediaProfile: 'CBZ' },
          metadata: { title: 'Chapter 1', readingDirection: 'LEFT_TO_RIGHT' }
        }
      });

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.resolveReadables('komga:book-123');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('komga:book-123');
      expect(result[0].isReadable()).toBe(true);
    });

    test('returns empty array for non-existent book', async () => {
      mockHttpClient.get.mockRejectedValue(new Error('Not found'));

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.resolveReadables('komga:not-found');
      expect(result).toEqual([]);
    });
  });

  describe('resolvePlayables', () => {
    test('returns empty array (readables are not playables)', async () => {
      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.resolvePlayables('komga:book-123');
      expect(result).toEqual([]);
    });
  });

  describe('getPageUrl', () => {
    test('ReadableItem generates correct page URL', async () => {
      mockHttpClient.get.mockResolvedValue({
        data: {
          id: 'book-123',
          name: 'Chapter 1',
          media: { pagesCount: 24, mediaProfile: 'CBZ' },
          metadata: { title: 'Chapter 1', readingDirection: 'LEFT_TO_RIGHT' }
        }
      });

      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const item = await adapter.getItem('komga:book-123');

      expect(item.getPageUrl(0)).toBe('/api/v1/proxy/komga/api/v1/books/book-123/pages/1');
      expect(item.getPageUrl(5)).toBe('/api/v1/proxy/komga/api/v1/books/book-123/pages/6');
      expect(item.getPageUrl(23)).toBe('/api/v1/proxy/komga/api/v1/books/book-123/pages/24');
    });
  });

  describe('getStoragePath', () => {
    test('returns komga as storage path', async () => {
      const adapter = new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient }
      );

      const result = await adapter.getStoragePath();
      expect(result).toBe('komga');
    });
  });
  describe('page manifest', () => {
    const book = {
      id: 'book-123', name: 'August 2010', seriesId: 'series-1',
      media: { pagesCount: 3, mediaProfile: 'PDF' },
      metadata: { title: 'August 2010', readingDirection: 'RIGHT_TO_LEFT' },
    };
    const pages = [
      { number: 1, fileName: 'p1.jpg', mediaType: 'image/jpeg', width: 3200, height: 4810 },
      { number: 2, fileName: 'p2.jpg', mediaType: 'image/jpeg', width: 6400, height: 4810 },
      { number: 3, fileName: 'p3.jpg', mediaType: 'image/jpeg', width: null, height: null },
    ];
    const adapterWith = (answers) => {
      mockHttpClient.get.mockImplementation(async (url) => {
        const answer = url.endsWith('/pages') ? answers.pages : answers.book;
        if (answer instanceof Error) throw answer;
        return { data: answer };
      });
      return new KomgaAdapter(
        { host: 'http://localhost:25600', apiKey: 'test-key' },
        { httpClient: mockHttpClient, readContents: answers.readContents }
      );
    };

    test('a book item names its manifest and resolves to the paged reader', async () => {
      const item = await adapterWith({ book, pages }).getItem('komga:book-123');

      expect(item.manifestUrl).toBe('/api/v1/content/manifest/komga/book-123');
      expect(item.totalPages).toBe(3);
      expect(item.contentType).toBe('paged');
      expect(item.metadata.contentFormat).toBe('readable_paged');
    });

    test('three Komga pages become a valid manifest', async () => {
      const manifest = await adapterWith({ book, pages }).getPageManifest('komga:book-123');

      expect(validatePageManifest(manifest)).toEqual({ valid: true, errors: [] });
      expect(manifest).toEqual({
        title: 'August 2010',
        cover: '/api/v1/proxy/komga/page/book-123/1?w=800',
        totalPages: 3,
        readingDirection: 'rtl',
        pages: [
          { index: 1, url: '/api/v1/proxy/komga/page/book-123/1', thumbnail: '/api/v1/proxy/komga/page/book-123/1?w=300', width: 3200, height: 4810, label: 'Page 1', description: 'Scanned page 1 of 3' },
          { index: 2, url: '/api/v1/proxy/komga/page/book-123/2', thumbnail: '/api/v1/proxy/komga/page/book-123/2?w=300', width: 6400, height: 4810, label: 'Page 2', description: 'Scanned page 2 of 3' },
          { index: 3, url: '/api/v1/proxy/komga/page/book-123/3', thumbnail: '/api/v1/proxy/komga/page/book-123/3?w=300', label: 'Page 3', description: 'Scanned page 3 of 3' },
        ],
        credits: [],
      });
    });

    test('pages are ordered by number and a vertical book reads left to right', async () => {
      const manifest = await adapterWith({
        book: { ...book, metadata: { title: 'Strip', readingDirection: 'WEBTOON' } },
        pages: [pages[2], pages[0], pages[1]],
      }).getPageManifest('book-123');

      expect(manifest.readingDirection).toBe('ltr');
      expect(manifest.pages.map(page => page.url.split('/').pop())).toEqual(['1', '2', '3']);
      expect(validatePageManifest(manifest).valid).toBe(true);
    });

    test('names the series and lists the articles whose page is known, in page order', async () => {
      const toc = { located: true, articles: [
        { title: 'Kaziranga', page: 120, pdfPage: 3, verified: true },
        { title: 'Lost', page: 9, pdfPage: 1, verified: false },
        { title: 'Tail Power', page: 18, pdfPage: 2, verified: true },
        { title: 'Past the end', page: 200, pdfPage: 9, verified: true },
      ] };
      const named = { ...book, seriesTitle: 'Example Magazine' };
      const readContents = vi.fn(() => toc);
      const manifest = await adapterWith({ book: named, pages, readContents }).getPageManifest('komga:book-123');
      expect(readContents).toHaveBeenCalledWith('book-123');
      expect(manifest.series).toBe('Example Magazine');
      expect(manifest.contents).toEqual([{ title: 'Tail Power', page: 2 }, { title: 'Kaziranga', page: 3 }]);
      expect(validatePageManifest(manifest).valid).toBe(true);

      const unreadable = () => { throw new Error('bad file'); };
      expect(await adapterWith({ book, pages, readContents: unreadable }).getPageManifest('book-123')).not.toHaveProperty('contents');
    });

    test('a Komga failure is thrown, never answered with a made-up manifest', async () => {
      await expect(adapterWith({ book, pages: new Error('ECONNREFUSED') }).getPageManifest('komga:book-123'))
        .rejects.toThrow('ECONNREFUSED');
      await expect(adapterWith({ book: new Error('timeout'), pages }).getPageManifest('komga:book-123'))
        .rejects.toThrow('timeout');
    });

    test.each([[[]], [null], [{ content: [] }], [[{ fileName: 'p1.jpg' }]], [[pages[0], pages[0]]]])(
      'an unusable page list %j is an error', async (answer) => {
        await expect(adapterWith({ book, pages: answer }).getPageManifest('komga:book-123')).rejects.toThrow();
      });
  });
});
