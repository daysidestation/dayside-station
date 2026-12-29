/**
 * Find the PDF page that holds a printed page number.
 *
 * A magazine PDF often leaves pages out (advertisements), so the distance
 * between a printed page number and its PDF page changes through the issue and
 * one offset per issue cannot be right. This walks to the page by reading
 * printed numbers, always from the numbered page nearest the one it wants.
 *
 * Photo pages often carry no number. A page is then found by counting from a
 * numbered page close by.
 */

/** Raise this when the search gets better: files with unverified articles are then searched again, once. */
export const LOCATOR_VERSION = 2;

/** How far a page without a number may be counted from a numbered one. */
const COUNT_FROM = 3;

const clamp = (page, pageCount) => Math.min(Math.max(page, 1), pageCount);

/** The numbered page whose number is nearest the one wanted: [pdfPage, printed], or null. */
function nearest(readings, printedPage) {
  let best = null;
  for (const [pdfPage, printed] of readings) {
    if (printed === null) continue;
    if (!best || Math.abs(printed - printedPage) < Math.abs(best[1] - printedPage)) best = [pdfPage, printed];
  }
  return best;
}

/** The numbered pages just before and just after the one wanted, or null unless both are known and in order. */
function around(readings, printedPage) {
  const numbered = [...readings].filter(([, printed]) => printed !== null);
  const before = nearest(numbered.filter(([, printed]) => printed < printedPage), printedPage);
  const after = nearest(numbered.filter(([, printed]) => printed > printedPage), printedPage);
  return before && after && before[0] < after[0] ? [before, after] : null;
}

/**
 * @param {Object} input
 * @param {number} input.printedPage - The page number as printed (from the contents page)
 * @param {number} input.guess - Where to look when no page has been read yet (1-indexed PDF page)
 * @param {number} input.pageCount - PDF pages in the book
 * @param {(pdfPage: number) => Promise<number|null>} input.read - The printed number on a PDF page, or null when none can be read
 * @param {Map<number, number|null>} [input.readings] - What is known of the book so far; this adds to it
 * @param {number} [input.maxReads=8]
 * @returns {Promise<{pdfPage: number, verified: boolean}>} The page found; or the best guess, unverified
 */
export async function locatePdfPage({ printedPage, guess, pageCount, read, readings = new Map(), maxReads = 8 }) {
  const target = () => {
    const near = nearest(readings, printedPage);
    if (!near) return clamp(guess, pageCount);
    // Between two numbered pages, aim in proportion: pages may be missing anywhere in the gap.
    const sides = Math.abs(near[1] - printedPage) > COUNT_FROM ? around(readings, printedPage) : null;
    if (sides) {
      const [[lowPage, low], [highPage, high]] = sides;
      return Math.round(lowPage + ((printedPage - low) / (high - low)) * (highPage - lowPage));
    }
    return clamp(near[0] + (printedPage - near[1]), pageCount);
  };
  /** An unread page to try: the target, or the closest one to it, first on the side the numbers point to. */
  const unread = (page) => {
    if (!readings.has(page)) return page;
    const side = (readings.get(page) ?? 0) > printedPage ? -1 : 1;
    for (let step = 1; step <= COUNT_FROM; step++) {
      for (const candidate of [page + side * step, page - side * step]) {
        if (candidate >= 1 && candidate <= pageCount && !readings.has(candidate)) return candidate;
      }
    }
    return null;
  };
  for (let reads = 0; ; reads++) {
    const near = nearest(readings, printedPage);
    if (near?.[1] === printedPage) return { pdfPage: near[0], verified: true };
    const page = target();
    // The page itself was read and has no number, and a numbered page is close: count from that one.
    if (near && readings.get(page) === null && Math.abs(near[1] - printedPage) <= COUNT_FROM) {
      return { pdfPage: page, verified: true };
    }
    const next = reads < maxReads ? unread(page) : null;
    if (next === null) return { pdfPage: page, verified: false };
    readings.set(next, await read(next));
  }
}

/**
 * Give every article its PDF page. A page is read at most once for the whole
 * book. A reading that fails is tried once more and then fails the whole book:
 * an outage must not pass for pages without numbers.
 *
 * @param {Object} input
 * @param {Array<{title: string, page: number, pdfPage?: number, verified?: boolean}>} input.articles - `page` is the printed page; an article already verified is kept and searched from
 * @param {number} input.offset - The issue's first-guess distance (PDF page = printed page + offset)
 * @param {number} input.pageCount
 * @param {(pdfPage: number) => Promise<number|null>} input.read
 * @returns {Promise<Array<{title: string, page: number, pdfPage: number, verified: boolean}>>}
 */
export async function locateArticles({ articles, offset = 0, pageCount, read }) {
  const readings = new Map();
  const readTwice = async (pdfPage) => {
    const printed = await read(pdfPage).catch(() => read(pdfPage));
    return Number.isSafeInteger(printed) && printed > 0 ? printed : null;
  };
  const done = (article) => article.verified === true && Number.isSafeInteger(article.pdfPage);
  for (const article of articles) if (done(article)) readings.set(article.pdfPage, article.page);

  let located = articles;
  // Twice: an article missed the first time may be close to one found after it.
  for (let pass = 0; pass < 2 && !located.every(done); pass++) {
    const next = [];
    for (const article of located) {
      next.push(done(article) ? article : {
        ...article,
        ...await locatePdfPage({ printedPage: article.page, guess: article.page + offset, pageCount, read: readTwice, readings }),
      });
    }
    located = next;
  }
  return located;
}
