import { vi } from 'vitest';
import { PagedMediaTocToolFactory } from './PagedMediaTocToolFactory.mjs';

// An issue whose PDF leaves two printed pages out at PDF pages 30 and 50.
const printedOn = (pdfPage) => pdfPage + [30, 50].filter((g) => pdfPage >= g).length * 2 - 5;

function build({ printed = printedOn } = {}) {
  const written = [];
  const deps = {
    logger: { info: vi.fn(), warn: vi.fn() },
    pagedMediaGateway: {
      getRecentBooks: vi.fn(),
      getPageThumbnail: vi.fn(),
      getPageImage: vi.fn(async (bookId, page) => ({ imageDataUri: `page:${page}`, sizeBytes: 1 })),
    },
    aiGateway: {
      isConfigured: () => true,
      chatWithImage: vi.fn(async (_messages, uri) => {
        const answer = printed(Number(uri.split(':')[1]));
        return answer == null ? 'none' : String(answer);
      }),
    },
    tocCacheDatastore: { readCache: vi.fn(), readQueryConfig: vi.fn(), writeCache: vi.fn((id, data) => written.push({ id, data })) },
  };
  const tools = Object.fromEntries(new PagedMediaTocToolFactory(deps).createSteps().map((tool) => [tool.name, tool]));
  return { tools, deps, written };
}

describe('PagedMediaTocToolFactory', () => {
  test('the agent never has to carry an article list between tools', () => {
    const tools = new PagedMediaTocToolFactory(build().deps).createTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['locate_cached_toc', 'read_issue_contents', 'scan_toc_cache']);
    for (const tool of tools) {
      expect(Object.values(tool.parameters.properties).map((p) => p.type)).not.toContain('array');
    }
  });

  describe('read_issue_contents', () => {
    const issue = { bookId: 'b', seriesLabel: 'S', issueTitle: 'I', pageCount: 128 };
    function issueWith(tocPages, articles) {
      const setup = build();
      const readNumber = setup.deps.aiGateway.chatWithImage.getMockImplementation();
      setup.deps.pagedMediaGateway.getPageThumbnail.mockImplementation(async (_id, page) => ({ imageDataUri: `thumb:${page}` }));
      setup.deps.aiGateway.chatWithImage.mockImplementation(async (messages, uri, options) => {
        if (uri.startsWith('thumb:')) return tocPages.includes(Number(uri.split(':')[1])) ? 'yes' : 'no';
        if (options.imageDetail === 'high') return JSON.stringify(articles);
        return readNumber(messages, uri, options);
      });
      return setup;
    }

    test('finds, reads, locates and saves the contents in one call', async () => {
      const { tools, written, deps } = issueWith([3, 4], [{ title: 'Early', page: 20 }, { title: 'Late', page: 60 }]);
      const result = await tools.read_issue_contents.execute(issue);
      expect(result).toMatchObject({ success: true, articleCount: 2, verified: 2 });
      expect(deps.pagedMediaGateway.getPageThumbnail).toHaveBeenCalledTimes(6);
      expect(written).toHaveLength(1);
      expect(written[0].data).toMatchObject({
        tocScanned: true, tocPage: 3, tocPageOffset: 5, located: true,
        articles: [{ title: 'Early', pdfPage: 25, verified: true }, { title: 'Late', pdfPage: 61, verified: true }],
      });
    });

    test('saves an empty file for an issue without contents, so it is not read again', async () => {
      const { tools, written } = issueWith([], []);
      await tools.read_issue_contents.execute(issue);
      expect(written[0].data).toMatchObject({ tocScanned: true, tocPage: null, articles: [] });
    });

    test('saves nothing when a page cannot be fetched', async () => {
      const { tools, written, deps } = issueWith([3], []);
      deps.pagedMediaGateway.getPageThumbnail.mockRejectedValue(new Error('offline'));
      expect((await tools.read_issue_contents.execute(issue)).error).toMatch(/offline/);
      expect(written).toEqual([]);
    });
  });

  test('detect_page_offset still finds the issue offset by consensus', async () => {
    const { tools } = build();
    const result = await tools.detect_page_offset.execute({ bookId: 'b', startPage: 6 });
    expect(result.tocPageOffset).toBe(5);
  });

  test('locate_article_pages gives each article the PDF page that holds it', async () => {
    const { tools } = build();
    const result = await tools.locate_article_pages.execute({
      bookId: 'b', pageCount: 128, tocPageOffset: 5,
      articles: [{ title: 'Early', page: 20 }, { title: 'Late', page: 60 }],
    });
    expect(result.articles).toEqual([
      { title: 'Early', page: 20, pdfPage: 25, verified: true },
      { title: 'Late', page: 60, pdfPage: 61, verified: true },
    ]);
    expect(result.verified).toBe(2);
    expect(result.unverified).toBe(0);
  });

  test('locate_article_pages keeps the estimate, unverified, when no number can be read', async () => {
    const { tools } = build({ printed: () => null });
    const result = await tools.locate_article_pages.execute({
      bookId: 'b', pageCount: 128, tocPageOffset: 5, articles: [{ title: 'A', page: 20 }],
    });
    expect(result.articles).toEqual([{ title: 'A', page: 20, pdfPage: 25, verified: false }]);
    expect(result.unverified).toBe(1);
  });

  test('locate_article_pages says so when the AI gateway is not configured', async () => {
    const { tools, deps } = build();
    deps.aiGateway.isConfigured = () => false;
    const result = await tools.locate_article_pages.execute({ bookId: 'b', pageCount: 128, tocPageOffset: 5, articles: [] });
    expect(result.error).toBe('AI gateway not configured');
  });

  test('write_toc_cache keeps located pages and marks the file located', async () => {
    const { tools, written } = build();
    await tools.write_toc_cache.execute({
      bookId: 'b', seriesLabel: 'S', issueTitle: 'I', pageCount: 128, tocPage: 3, tocPageOffset: 5,
      articles: [
        { title: 'Early', page: 20, pdfPage: 25, verified: true },
        { title: 'Lost', page: 150, pdfPage: 128, verified: false },
        { title: 'Outside', page: 60, pdfPage: 400, verified: true },
      ],
    });
    expect(written[0].data.located).toBe(true);
    expect(written[0].data.articles).toEqual([
      { title: 'Early', page: 20, pdfPage: 25, verified: true },
      { title: 'Lost', page: 150, pdfPage: 128, verified: false },
    ]);
  });

  test('write_toc_cache without located pages writes what it wrote before', async () => {
    const { tools, written } = build();
    await tools.write_toc_cache.execute({
      bookId: 'b', seriesLabel: 'S', issueTitle: 'I', pageCount: 128, tocPage: 3, tocPageOffset: 5,
      articles: [{ title: 'Early', page: 20 }, { title: 'Past the end', page: 130 }],
    });
    expect(written[0].data).toEqual({
      bookId: 'b', series: 'S', issue: 'I', pages: 128, tocScanned: true, tocPage: 3, tocPageOffset: 5,
      articles: [{ title: 'Early', page: 20 }],
    });
  });

  describe('contents files written before pages were located', () => {
    const series = { params: { series: [{ id: 's1', label: 'Series' }], recent_issues: 6 } };
    const caches = {
      scanned: { bookId: 'scanned', pages: 128, tocScanned: true, tocPage: 3, tocPageOffset: 5, articles: [{ title: 'Early', page: 20 }, { title: 'Late', page: 60 }] },
      bookmarks: { bookId: 'bookmarks', pages: 90, articles: [{ title: 'Chapter', page: 12 }, { title: 'Outside', page: 200 }] },
      located: { bookId: 'located', pages: 128, tocScanned: true, tocPageOffset: 5, located: true, articles: [{ title: 'Done', page: 20, pdfPage: 25, verified: true }] },
      empty: { bookId: 'empty', pages: 40, tocScanned: true, tocPage: null, tocPageOffset: 0, articles: [] },
    };
    const setup = () => {
      const built = build();
      built.deps.tocCacheDatastore.readQueryConfig.mockReturnValue(series);
      built.deps.tocCacheDatastore.readCache.mockImplementation((id) => caches[id] ?? null);
      built.deps.pagedMediaGateway.getRecentBooks.mockResolvedValue(
        ['scanned', 'bookmarks', 'located', 'empty', 'fresh'].map((id) => ({ id, title: id, pageCount: 128 })));
      return built;
    };

    test('scan_toc_cache lists them to locate, apart from the books to process', async () => {
      const { tools } = setup();
      const result = await tools.scan_toc_cache.execute({});
      expect(result.booksToProcess.map((b) => b.bookId)).toEqual(['fresh']);
      expect(result.booksToLocate.map((b) => b.bookId)).toEqual(['scanned', 'bookmarks']);
      expect(result.locateCount).toBe(2);
    });

    test('locate_cached_toc finds the pages of a scanned file and keeps the rest of it', async () => {
      const { tools, written } = setup();
      const result = await tools.locate_cached_toc.execute({ bookId: 'scanned' });
      expect(result).toMatchObject({ bookId: 'scanned', verified: 2, unverified: 0 });
      expect(written).toEqual([{ id: 'scanned', data: {
        ...caches.scanned, located: true, locator: 2,
        articles: [
          { title: 'Early', page: 20, pdfPage: 25, verified: true },
          { title: 'Late', page: 60, pdfPage: 61, verified: true },
        ],
      } }]);
    });

    test('locate_cached_toc leaves the file for a later run when a page cannot be read', async () => {
      const { tools, written, deps } = setup();
      deps.aiGateway.chatWithImage.mockRejectedValue(new Error('over quota'));
      expect((await tools.locate_cached_toc.execute({ bookId: 'scanned' })).error).toMatch(/over quota/);
      deps.aiGateway.chatWithImage.mockReset().mockResolvedValue('');
      expect((await tools.locate_cached_toc.execute({ bookId: 'scanned' })).error).toMatch(/No answer/);
      expect(written).toEqual([]);
    });

    test('locate_cached_toc trusts PDF bookmarks as they are and reads no page', async () => {
      const { tools, written, deps } = setup();
      await tools.locate_cached_toc.execute({ bookId: 'bookmarks' });
      expect(deps.aiGateway.chatWithImage).not.toHaveBeenCalled();
      expect(written[0].data.located).toBe(true);
      expect(written[0].data.articles).toEqual([{ title: 'Chapter', page: 12, pdfPage: 12, verified: true }]);
    });

    test('a file an earlier search left unfinished is searched again, once', async () => {
      const { tools, written, deps } = setup();
      const old = { ...caches.located, articles: [...caches.located.articles, { title: 'Missed', page: 60, pdfPage: 65, verified: false }] };
      deps.tocCacheDatastore.readCache.mockImplementation((id) => (id === 'located' ? written.at(-1)?.data ?? old : null));
      expect((await tools.scan_toc_cache.execute({})).booksToLocate.map((b) => b.bookId)).toEqual(['located']);
      await tools.locate_cached_toc.execute({ bookId: 'located' });
      expect(written).toHaveLength(1);
      expect(written[0].data.articles[0]).toEqual(caches.located.articles[0]);
      expect((await tools.scan_toc_cache.execute({})).booksToLocate).toEqual([]);
    });

    test('locate_cached_toc leaves a located file, an empty one and a missing one alone', async () => {
      const { tools, written, deps } = setup();
      for (const bookId of ['located', 'empty', 'fresh']) {
        expect((await tools.locate_cached_toc.execute({ bookId })).skipped).toBeTruthy();
      }
      expect(written).toEqual([]);
      expect(deps.aiGateway.chatWithImage).not.toHaveBeenCalled();
    });
  });
});
