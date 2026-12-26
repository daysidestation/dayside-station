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
  const tools = Object.fromEntries(new PagedMediaTocToolFactory(deps).createTools().map((tool) => [tool.name, tool]));
  return { tools, deps, written };
}

describe('PagedMediaTocToolFactory', () => {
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
});
