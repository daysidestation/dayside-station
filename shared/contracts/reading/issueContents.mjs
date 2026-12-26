/**
 * What a contents file says about an issue's articles.
 */

/**
 * The PDF page that holds an article. A contents file the agent has located
 * records it per article (`pdfPage`); an older file has only the printed page
 * and one offset for the whole issue.
 */
export const pdfPageOf = (article, offset) => (Number.isSafeInteger(article.pdfPage) ? article.pdfPage : article.page + offset);

/** The articles a contents file can vouch for: in a located file, only those whose page was verified. */
export const trustedArticles = (toc) => {
  const articles = toc?.articles || [];
  return toc?.located ? articles.filter(a => a.verified === true) : articles;
};

/**
 * The contents a reader shows: titles with the page each starts on, in page order.
 *
 * @param {Object|null} toc - Contents file
 * @param {number} totalPages
 * @returns {Array<{title: string, page: number}>}
 */
export function issueContents(toc, totalPages) {
  const offset = toc?.tocPageOffset || 0;
  return trustedArticles(toc)
    .map(article => ({ title: String(article?.title ?? '').trim(), page: pdfPageOf(article, offset) }))
    .filter(({ title, page }) => title && Number.isSafeInteger(page) && page >= 1 && page <= totalPages)
    .sort((a, b) => a.page - b.page);
}
