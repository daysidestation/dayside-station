// __backend/src/3_applications/agents/paged-media-toc/tools/PagedMediaTocToolFactory.mjs

import { ToolFactory } from "../../../../../../../../__capabilities/agent-runtime/server/application/framework/ToolFactory.mjs";
import { createTool } from "../../../../../../../../__capabilities/agent-runtime/server/application/ports/ITool.mjs";
import { locateArticles, LOCATOR_VERSION } from './locatePdfPage.mjs';

/** A contents file to locate: never done, or done by an earlier search that left articles unverified. */
const needsLocating = (toc) => !toc.located
  || ((toc.locator ?? 1) < LOCATOR_VERSION && toc.articles.some((a) => a.verified !== true));

export class PagedMediaTocToolFactory extends ToolFactory {
  static domain = 'paged-media-toc';

  /** What the agent is given. The steps inside read_issue_contents stay in code: a model asked to carry
   *  a long article list from one tool to the next gets it wrong, and the issue is never saved. */
  createTools() {
    const agentTools = ['scan_toc_cache', 'read_issue_contents', 'locate_cached_toc'];
    return this.createSteps().filter((tool) => agentTools.includes(tool.name));
  }

  /** Every step on its own. */
  createSteps() {
    const { pagedMediaGateway, tocCacheDatastore, aiGateway, logger } = this.deps;

    if (!pagedMediaGateway) {
      logger.warn?.('paged-media-toc.tools.no_gateway');
      return [];
    }

    /**
     * The page number printed on a PDF page, or null when none can be read.
     * Throws when the page cannot be fetched or the reader gives no answer.
     */
    const readPrintedPage = async (bookId, pdfPage) => {
      const fetchResult = await pagedMediaGateway.getPageImage(bookId, pdfPage);
      const messages = [
        { role: 'user', content: 'What page number is printed on this page? Look for a number at the top or bottom of the page that indicates the page number. Reply with ONLY the number (e.g. "42"), or "none" if no page number is visible.' },
      ];
      const response = await aiGateway.chatWithImage(messages, fetchResult.imageDataUri, {
        model: 'gpt-4o-mini',
        maxTokens: 10,
      });
      const answer = (response || '').trim().toLowerCase();
      if (!answer) throw new Error('No answer from the page reader');
      const parsed = parseInt(answer, 10);
      if (!isNaN(parsed) && parsed > 0) return parsed;
      logger.info?.('paged-media-toc.page_number.none', { bookId, pdfPage, answer });
      return null;
    };

    // ---------------------------------------------------------------
    // Tool 1: scan_toc_cache
    // ---------------------------------------------------------------
    const scanTocCache = createTool({
      name: 'scan_toc_cache',
      description: 'Scan the TOC cache. Returns booksToProcess (books that need TOC extraction) and booksToLocate (books whose contents are fine but were saved before each article had its PDF page: call locate_cached_toc for each). Returns books with empty articles arrays that have not been previously scanned (no tocScanned flag). Also returns books whose cached articles mostly match redflags patterns from the query config (junk PDF bookmarks). Fetches the full book list from the media server for all configured series to find books not yet cached.',
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
      execute: async () => {
        const config = tocCacheDatastore.readQueryConfig();
        if (!config?.params?.series) {
          return { error: 'No series configured', booksToProcess: [], count: 0 };
        }

        const seriesList = config.params.series;
        const recentCount = config.params.recent_issues || 6;
        const redflags = (config.params.redflags || []).map(p => new RegExp(p, 'i'));
        const booksToProcess = [];
        // Books whose contents were written before pages were located per article.
        const booksToLocate = [];

        for (const series of seriesList) {
          let books;
          try {
            books = await pagedMediaGateway.getRecentBooks(series.id, recentCount);
          } catch (err) {
            logger.warn?.('paged-media-toc.scan.series_error', { seriesId: series.id, error: err.message });
            continue;
          }

          for (const book of books) {
            const cached = tocCacheDatastore.readCache(book.id);
            const entry = { bookId: book.id, seriesId: series.id, seriesLabel: series.label, issueTitle: book.title, pageCount: book.pageCount };
            const keep = () => { if (cached?.articles?.length > 0 && needsLocating(cached)) booksToLocate.push(entry); };
            if (cached?.tocScanned) { keep(); continue; }

            // If articles exist, check whether they're junk (match redflags)
            if (cached?.articles?.length > 0) {
              if (redflags.length === 0) { keep(); continue; }
              const junkCount = cached.articles.filter(a =>
                redflags.some(rx => rx.test(a.title))
              ).length;
              // Skip if less than half the articles are junk
              if (junkCount < cached.articles.length / 2) { keep(); continue; }
            }

            booksToProcess.push({
              bookId: book.id,
              seriesId: series.id,
              seriesLabel: series.label,
              issueTitle: book.title,
              pageCount: book.pageCount,
            });
          }
        }

        return {
          totalConfiguredSeries: seriesList.length,
          booksToProcess,
          count: booksToProcess.length,
          booksToLocate,
          locateCount: booksToLocate.length,
        };
      },
    });

    // ---------------------------------------------------------------
    // Tool 2: scan_page_for_toc
    // ---------------------------------------------------------------
    const scanPageForToc = createTool({
      name: 'scan_page_for_toc',
      description: 'Fetch a thumbnail of a specific page from a book and use AI vision to check if it is a table of contents page. Returns { isToc: true/false }. This is the cheap detection step — use before committing to full-res extraction.',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
          page: { type: 'integer', description: '1-indexed page number' },
        },
        required: ['bookId', 'page'],
      },
      execute: async ({ bookId, page }) => {
        let fetchResult;
        try {
          fetchResult = await pagedMediaGateway.getPageThumbnail(bookId, page);
        } catch (err) {
          return { error: `Failed to fetch thumbnail: ${err.message}`, bookId, page };
        }

        if (!aiGateway?.isConfigured?.()) {
          return { error: 'AI gateway not configured' };
        }

        const messages = [
          { role: 'user', content: 'Is this page a table of contents or index page from a magazine? A table of contents typically lists article titles with corresponding page numbers. Answer with ONLY "yes" or "no".' },
        ];
        const response = await aiGateway.chatWithImage(messages, fetchResult.imageDataUri, {
          model: 'gpt-4o-mini',
          maxTokens: 10,
        });
        const answer = (response || '').trim().toLowerCase();
        const isToc = answer.startsWith('yes');
        logger.info?.('paged-media-toc.scan_page', { bookId, page, isToc, answer });
        return { bookId, page, isToc, rawAnswer: answer };
      },
    });

    // ---------------------------------------------------------------
    // Tool 3: extract_toc_from_page
    // ---------------------------------------------------------------
    const extractTocFromPage = createTool({
      name: 'extract_toc_from_page',
      description: 'Fetch a full-resolution page image and send it to AI vision to extract structured table-of-contents data. Returns an array of {title, page} objects. This is the expensive step — only call after confirming the page is a TOC via scan_page_for_toc.',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
          page: { type: 'integer', description: '1-indexed page number of the TOC page' },
          pageCount: { type: 'integer', description: 'Total pages in the book (for validation)' },
        },
        required: ['bookId', 'page', 'pageCount'],
      },
      execute: async ({ bookId, page, pageCount }) => {
        if (!aiGateway?.isConfigured?.()) {
          return { error: 'AI gateway not configured' };
        }

        let fetchResult;
        try {
          fetchResult = await pagedMediaGateway.getPageImage(bookId, page);
        } catch (err) {
          return { error: `Failed to fetch page: ${err.message}`, bookId, page };
        }

        const messages = [
          { role: 'user', content: `This is a table of contents page from a magazine. Extract every article or feature title and its page number. Return ONLY a JSON array of objects with "title" and "page" fields. Example: [{"title": "The Future of AI", "page": 22}, {"title": "Climate Report", "page": 38}]. Rules:
- Include only actual articles/features, not section headers like "FEATURES" or "DEPARTMENTS" unless they have page numbers
- Use the exact title text as printed
- Page numbers must be integers
- Skip ads, editor letters, and minor items like "Letters to the Editor"
- If a title spans multiple lines, combine into one string` },
        ];
        const response = await aiGateway.chatWithImage(messages, fetchResult.imageDataUri, {
          maxTokens: 2000,
          imageDetail: 'high',
        });

        let articles = [];
        try {
          const jsonMatch = response.match(/\[[\s\S]*\]/);
          if (jsonMatch) {
            articles = JSON.parse(jsonMatch[0]);
          }
        } catch (err) {
          logger.warn?.('paged-media-toc.extract.parse_error', { bookId, page, error: err.message, response });
          return { error: 'Failed to parse AI response as JSON', bookId, page, rawResponse: response };
        }

        articles = articles
          .filter(a => a && typeof a.title === 'string' && typeof a.page === 'number')
          .map(a => ({ title: a.title.trim(), page: Math.round(a.page) }))
          .filter(a => a.page >= 1 && (!pageCount || a.page <= pageCount));

        logger.info?.('paged-media-toc.extract.success', { bookId, page, articleCount: articles.length });
        return { bookId, tocPage: page, articles };
      },
    });

    // ---------------------------------------------------------------
    // Tool 4: detect_page_offset
    // ---------------------------------------------------------------
    const detectPageOffset = createTool({
      name: 'detect_page_offset',
      description: 'Detect the offset between printed page numbers and vendor page indices. Scans full-resolution pages starting from a given page, asking AI to read the printed page number. Reads up to 10 pages and requires 2+ to agree on the same offset (consensus). Returns the offset (vendor_page - printed_page).',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
          startPage: { type: 'integer', description: '1-indexed page to start scanning from (typically tocPage + 1)' },
        },
        required: ['bookId', 'startPage'],
      },
      execute: async ({ bookId, startPage }) => {
        const maxAttempts = 10;
        const readings = [];

        if (!aiGateway?.isConfigured?.()) {
          return { error: 'AI gateway not configured' };
        }

        for (let i = 0; i < maxAttempts; i++) {
          const vendorPage = startPage + i;
          let parsed;
          try {
            parsed = await readPrintedPage(bookId, vendorPage);
          } catch (err) {
            logger.warn?.('paged-media-toc.offset.fetch_error', { bookId, vendorPage, error: err.message });
            continue;
          }

          if (parsed !== null) {
            const offset = vendorPage - parsed;
            readings.push({ vendorPage, printedPage: parsed, offset });
            logger.info?.('paged-media-toc.offset.reading', { bookId, vendorPage, printedPage: parsed, offset });
          }
        }

        if (readings.length < 2) {
          logger.info?.('paged-media-toc.offset.insufficient_readings', { bookId, startPage, readings: readings.length });
          return { bookId, tocPageOffset: 0, reason: 'insufficient_readings', readings };
        }

        // Find consensus offset (mode)
        const counts = {};
        for (const r of readings) {
          counts[r.offset] = (counts[r.offset] || 0) + 1;
        }
        const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
        const [bestOffset, bestCount] = sorted[0];

        if (bestCount < 2) {
          logger.info?.('paged-media-toc.offset.no_consensus', { bookId, counts, readings });
          return { bookId, tocPageOffset: 0, reason: 'no_consensus', readings };
        }

        const tocPageOffset = parseInt(bestOffset, 10);
        logger.info?.('paged-media-toc.offset.consensus', { bookId, tocPageOffset, agreement: `${bestCount}/${readings.length}`, readings });
        return { bookId, tocPageOffset, agreement: `${bestCount}/${readings.length}`, readings };
      },
    });

    // ---------------------------------------------------------------
    // Tool 5: locate_article_pages
    // ---------------------------------------------------------------
    const locateArticlePages = createTool({
      name: 'locate_article_pages',
      description: 'Find the PDF page that holds each article. A magazine PDF often leaves pages out, so one offset per issue drifts; this reads printed page numbers around each article (no page twice) and returns the articles with pdfPage and verified. Pass its articles to write_toc_cache unchanged.',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
          pageCount: { type: 'integer', description: 'Total pages in book' },
          tocPageOffset: { type: 'integer', description: 'Offset from detect_page_offset, used as the first guess. 0 if not detected.' },
          articles: { type: 'array', description: 'Array of {title, page} objects, page as printed' },
        },
        required: ['bookId', 'pageCount', 'articles'],
      },
      execute: async ({ bookId, pageCount, tocPageOffset, articles }) => {
        if (!aiGateway?.isConfigured?.()) {
          return { error: 'AI gateway not configured' };
        }
        let reads = 0;
        let located;
        try {
          located = await locateArticles({
            articles: articles || [],
            offset: tocPageOffset || 0,
            pageCount,
            read: async (pdfPage) => { reads += 1; return readPrintedPage(bookId, pdfPage); },
          });
        } catch (err) {
          logger.warn?.('paged-media-toc.locate.failed', { bookId, reads, error: err.message });
          return { error: `Could not read the pages: ${err.message}. Save the articles without pdfPage; they are located on a later run.`, bookId };
        }
        const verified = located.filter(a => a.verified).length;
        logger.info?.('paged-media-toc.locate.done', { bookId, articles: located.length, verified, unverified: located.length - verified, reads });
        return { bookId, articles: located, verified, unverified: located.length - verified, reads };
      },
    });

    // ---------------------------------------------------------------
    // Tool 6: locate_cached_toc
    // ---------------------------------------------------------------
    const locateCachedToc = createTool({
      name: 'locate_cached_toc',
      description: 'Add the PDF page of each article to a contents file that was saved without them, and mark it located. Contents read from a TOC page are located by reading printed page numbers; contents from PDF bookmarks are already PDF pages and need no reading. Changes nothing else in the file. Call once per book in booksToLocate.',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
        },
        required: ['bookId'],
      },
      execute: async ({ bookId }) => {
        const cached = tocCacheDatastore.readCache(bookId);
        if (!cached) return { bookId, skipped: 'no_contents_file' };
        if (!cached.articles?.length) return { bookId, skipped: 'no_articles' };
        if (!needsLocating(cached)) return { bookId, skipped: 'already_located' };
        const pageCount = cached.pages || 0;
        if (pageCount <= 0) return { bookId, skipped: 'no_page_count' };

        let located;
        let reads = 0;
        if (cached.tocScanned) {
          if (!aiGateway?.isConfigured?.()) return { error: 'AI gateway not configured' };
          try {
            located = await locateArticles({
              articles: cached.articles,
              offset: cached.tocPageOffset || 0,
              pageCount,
              read: async (pdfPage) => { reads += 1; return readPrintedPage(bookId, pdfPage); },
            });
          } catch (err) {
            // The file stays as it is, so the next run takes it up again.
            logger.warn?.('paged-media-toc.locate.failed', { bookId, reads, error: err.message });
            return { error: `Could not read the pages: ${err.message}. The contents file was not changed.`, bookId };
          }
        } else {
          // PDF bookmarks point at PDF pages already.
          located = cached.articles
            .filter(a => a.page >= 1 && a.page <= pageCount)
            .map(a => ({ ...a, pdfPage: a.page, verified: true }));
        }
        if (located.length === 0) return { bookId, skipped: 'no_articles_inside_the_book' };

        const verified = located.filter(a => a.verified).length;
        tocCacheDatastore.writeCache(bookId, { ...cached, located: true, locator: LOCATOR_VERSION, articles: located });
        logger.info?.('paged-media-toc.locate.cached', { bookId, articles: located.length, verified, unverified: located.length - verified, reads });
        return { bookId, articles: located.length, verified, unverified: located.length - verified, reads };
      },
    });

    // ---------------------------------------------------------------
    // Tool 7: write_toc_cache
    // ---------------------------------------------------------------
    const writeTocCache = createTool({
      name: 'write_toc_cache',
      description: 'Write extracted TOC data to the YAML cache for a book. Sets tocScanned: true so the book is not re-processed. If no articles were found, writes an empty array with tocScanned: true. Articles from locate_article_pages keep their pdfPage and verified, and the file is marked located.',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
          seriesLabel: { type: 'string', description: 'Series name' },
          issueTitle: { type: 'string', description: 'Issue title' },
          pageCount: { type: 'integer', description: 'Total pages in book' },
          tocPage: { type: 'integer', description: 'Page number where TOC was found (null if not found)' },
          tocPageOffset: { type: 'integer', description: 'Offset between vendor page indices and printed page numbers (vendor_page = printed_page + offset). 0 if not detected.' },
          articles: {
            type: 'array',
            description: 'Array of {title, page} objects extracted from the TOC, or the {title, page, pdfPage, verified} objects from locate_article_pages',
          },
        },
        required: ['bookId', 'seriesLabel', 'issueTitle', 'pageCount', 'articles'],
      },
      execute: async ({ bookId, seriesLabel, issueTitle, pageCount, tocPage, tocPageOffset, articles }) => {
        const offset = tocPageOffset || 0;
        // A located article is judged by the PDF page found for it; any other by the issue offset.
        const pdfPageOf = a => (Number.isSafeInteger(a.pdfPage) ? a.pdfPage : a.page + offset);
        const validArticles = (articles || []).filter(a => {
          const vendorPage = pdfPageOf(a);
          return vendorPage >= 1 && vendorPage <= pageCount;
        });
        const located = validArticles.length > 0 && validArticles.every(a => Number.isSafeInteger(a.pdfPage));
        const rejected = (articles || []).length - validArticles.length;
        if (rejected > 0) {
          logger.warn?.('paged-media-toc.cache.out_of_bounds', {
            bookId, rejected, pageCount, offset,
            droppedPages: (articles || []).filter(a => {
              const vp = pdfPageOf(a);
              return vp < 1 || vp > pageCount;
            }).map(a => ({ title: a.title, printedPage: a.page, vendorPage: pdfPageOf(a) })),
          });
        }

        const warnings = [];
        if (validArticles.length > 0 && offset === 0 && !tocPageOffset) {
          warnings.push('offset_not_detected');
          logger.warn?.('paged-media-toc.cache.offset_missing', {
            bookId, articleCount: validArticles.length,
            hint: 'Articles saved with offset 0 — printed page numbers used as vendor pages. Run detect_page_offset if not already done.',
          });
        }

        const tocData = {
          bookId,
          series: seriesLabel,
          issue: issueTitle,
          pages: pageCount,
          tocScanned: true,
          tocPage: tocPage || null,
          tocPageOffset: offset,
          ...(located ? { located: true, locator: LOCATOR_VERSION } : {}),
          articles: validArticles,
          ...(warnings.length > 0 ? { warnings } : {}),
        };
        tocCacheDatastore.writeCache(bookId, tocData);
        logger.info?.('paged-media-toc.cache.written', { bookId, articleCount: validArticles.length, rejected });
        return { success: true, bookId, articleCount: validArticles.length, rejected, warnings };
      },
    });

    // ---------------------------------------------------------------
    // Tool 8: read_issue_contents
    // ---------------------------------------------------------------
    const readIssueContents = createTool({
      name: 'read_issue_contents',
      description: 'Do everything for one book in booksToProcess: find its table of contents in the first pages, read the articles, find the PDF page of each, and save them. Saves an empty contents file when the book has no table of contents. Call once per book.',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: 'Book ID' },
          seriesLabel: { type: 'string', description: 'Series name' },
          issueTitle: { type: 'string', description: 'Issue title' },
          pageCount: { type: 'integer', description: 'Total pages in book' },
        },
        required: ['bookId', 'seriesLabel', 'issueTitle', 'pageCount'],
      },
      execute: async ({ bookId, seriesLabel, issueTitle, pageCount }) => {
        const failed = (step, error) => {
          logger.warn?.('paged-media-toc.issue.failed', { bookId, step, error });
          return { error: `${step}: ${error}. Nothing was saved.`, bookId };
        };
        // Contents can run over several pages; two other pages in a row after them end the search.
        const tocPages = [];
        for (let page = 1; page <= Math.min(8, pageCount); page += 1) {
          if (tocPages.length > 0 && page - tocPages.at(-1) > 2) break;
          const seen = await scanPageForToc.execute({ bookId, page });
          if (seen.error) return failed('scan', seen.error);
          if (seen.isToc) tocPages.push(page);
        }

        const articles = [];
        for (const page of tocPages) {
          const found = await extractTocFromPage.execute({ bookId, page, pageCount });
          if (found.error) return failed('extract', found.error);
          for (const a of found.articles) {
            if (!articles.some((b) => b.title === a.title && b.page === a.page)) articles.push(a);
          }
        }

        const issue = { bookId, seriesLabel, issueTitle, pageCount, tocPage: tocPages[0] };
        if (articles.length === 0) return writeTocCache.execute({ ...issue, tocPageOffset: 0, articles });

        const { tocPageOffset, error } = await detectPageOffset.execute({ bookId, startPage: tocPages.at(-1) + 1 });
        if (error) return failed('offset', error);
        const located = await locateArticlePages.execute({ bookId, pageCount, tocPageOffset, articles });
        // Saved without PDF pages when they could not be read: a later run locates them.
        const saved = await writeTocCache.execute({ ...issue, tocPageOffset, articles: located.articles ?? articles });
        return { ...saved, verified: located.verified ?? 0, unverified: located.unverified ?? articles.length };
      },
    });

    return [readIssueContents, scanTocCache, scanPageForToc, extractTocFromPage, detectPageOffset, locateArticlePages, locateCachedToc, writeTocCache];
  }
}
