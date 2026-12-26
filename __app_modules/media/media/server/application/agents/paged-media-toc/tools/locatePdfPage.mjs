/**
 * Find the PDF page that holds a printed page number.
 *
 * A magazine PDF often leaves pages out (advertisements), so the distance
 * between a printed page number and its PDF page grows through the issue and
 * one offset per issue cannot be right. This walks to the page by reading
 * printed numbers: each reading says how far off the guess was.
 */

const clamp = (page, pageCount) => Math.min(Math.max(page, 1), pageCount);

/**
 * @param {Object} input
 * @param {number} input.printedPage - The page number as printed (from the contents page)
 * @param {number} input.guess - Where to look first (1-indexed PDF page)
 * @param {number} input.pageCount - PDF pages in the book
 * @param {(pdfPage: number) => Promise<number|null>} input.read - The printed number on a PDF page, or null when none can be read
 * @param {number} [input.maxReads=6]
 * @returns {Promise<{pdfPage: number, verified: boolean}>} The page found; or the clamped guess, unverified
 */
export async function locatePdfPage({ printedPage, guess, pageCount, read, maxReads = 6 }) {
  const estimate = clamp(guess, pageCount);
  const seen = new Set();
  let page = estimate;
  for (let i = 0; i < maxReads && !seen.has(page); i++) {
    seen.add(page);
    const printed = await read(page);
    if (printed === printedPage) return { pdfPage: page, verified: true };
    page = clamp(printed == null ? page + 1 : page + (printedPage - printed), pageCount);
  }
  return { pdfPage: estimate, verified: false };
}

/**
 * Give every article its PDF page. A page is read at most once for the whole
 * book. A reading that fails is tried once more and then fails the whole book:
 * an outage must not pass for pages without numbers.
 *
 * @param {Object} input
 * @param {Array<{title: string, page: number}>} input.articles - `page` is the printed page
 * @param {number} input.offset - The issue's first-guess distance (PDF page = printed page + offset)
 * @param {number} input.pageCount
 * @param {(pdfPage: number) => Promise<number|null>} input.read
 * @returns {Promise<Array<{title: string, page: number, pdfPage: number, verified: boolean}>>}
 */
export async function locateArticles({ articles, offset = 0, pageCount, read }) {
  const readings = new Map();
  const readOnce = async (pdfPage) => {
    if (!readings.has(pdfPage)) {
      const printed = await read(pdfPage).catch(() => read(pdfPage));
      readings.set(pdfPage, Number.isSafeInteger(printed) && printed > 0 ? printed : null);
    }
    return readings.get(pdfPage);
  };
  const located = [];
  for (const article of articles) {
    const found = await locatePdfPage({ printedPage: article.page, guess: article.page + offset, pageCount, read: readOnce });
    located.push({ ...article, ...found });
  }
  return located;
}
