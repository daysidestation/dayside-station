import { vi } from 'vitest';
import { locatePdfPage, locateArticles } from './locatePdfPage.mjs';

// The printed number on each PDF page of an issue that leaves pages out: each
// gap skips two printed pages, so the printed-to-PDF distance grows.
const issue = (gaps) => (pdfPage) => pdfPage + gaps.filter((g) => pdfPage >= g).length * 2 - 5;

describe('locatePdfPage', () => {
  test('finds the page at a constant offset in one reading', async () => {
    const read = vi.fn(async (p) => p - 5);
    expect(await locatePdfPage({ printedPage: 20, guess: 25, pageCount: 128, read }))
      .toEqual({ pdfPage: 25, verified: true });
    expect(read).toHaveBeenCalledTimes(1);
  });

  test('converges when the gap grows through the issue', async () => {
    const read = vi.fn(async (p) => issue([30, 50, 70, 90])(p));
    const found = await locatePdfPage({ printedPage: 100, guess: 105, pageCount: 128, read });
    expect(found.verified).toBe(true);
    expect(await read(found.pdfPage)).toBe(100);
  });

  test('steps past a page with no printed number', async () => {
    const read = vi.fn(async (p) => (p === 25 ? null : p - 6));
    expect(await locatePdfPage({ printedPage: 20, guess: 25, pageCount: 128, read }))
      .toEqual({ pdfPage: 26, verified: true });
  });

  test('gives the clamped estimate, unverified, when no number can be read', async () => {
    const read = vi.fn(async () => null);
    expect(await locatePdfPage({ printedPage: 120, guess: 140, pageCount: 128, read }))
      .toEqual({ pdfPage: 128, verified: false });
  });

  test('never reads outside the book and stops within its budget', async () => {
    const read = vi.fn(async (p) => p + 400);
    await locatePdfPage({ printedPage: 3, guess: 2, pageCount: 10, read });
    expect(read.mock.calls.length).toBeLessThanOrEqual(8);
    for (const [page] of read.mock.calls) {
      expect(page).toBeGreaterThanOrEqual(1);
      expect(page).toBeLessThanOrEqual(10);
    }
  });
});

describe('locateArticles', () => {
  test('gives every article its PDF page and reads no page twice', async () => {
    const read = vi.fn(async (p) => issue([30, 50])(p));
    const articles = [{ title: 'A', page: 20 }, { title: 'B', page: 60 }, { title: 'C', page: 60 }];
    const located = await locateArticles({ articles, offset: 5, pageCount: 128, read });
    expect(located).toEqual([
      { title: 'A', page: 20, pdfPage: 25, verified: true },
      { title: 'B', page: 60, pdfPage: 61, verified: true },
      { title: 'C', page: 60, pdfPage: 61, verified: true },
    ]);
    const pagesRead = read.mock.calls.map(([p]) => p);
    expect(new Set(pagesRead).size).toBe(pagesRead.length);
  });

  test('keeps the estimate, unverified, for an article it cannot find', async () => {
    const read = vi.fn(async () => null);
    expect(await locateArticles({ articles: [{ title: 'A', page: 20 }], offset: 5, pageCount: 128, read }))
      .toEqual([{ title: 'A', page: 20, pdfPage: 25, verified: false }]);
  });

  test('tries a failed reading once more, then fails the book instead of calling the page blank', async () => {
    const articles = [{ title: 'A', page: 19 }];
    const once = vi.fn(async (p) => { if (once.mock.calls.length === 1) throw new Error('fetch failed'); return p - 6; });
    expect(await locateArticles({ articles, offset: 6, pageCount: 128, read: once }))
      .toEqual([{ title: 'A', page: 19, pdfPage: 25, verified: true }]);
    const down = vi.fn(async () => { throw new Error('fetch failed'); });
    await expect(locateArticles({ articles, offset: 6, pageCount: 128, read: down })).rejects.toThrow('fetch failed');
    expect(down).toHaveBeenCalledTimes(2);
  });

  // The issue that showed the need: photo pages without numbers, and a distance that turns around.
  const august = { 71: 92, 93: 122, 97: 126, 100: 134 };

  test('counts from a numbered page close by when the page has no number', async () => {
    const read = vi.fn(async (p) => august[p] ?? null);
    const located = await locateArticles({ articles: [
      { title: 'Lands', page: 92, pdfPage: 71, verified: true }, { title: 'Park', page: 120, pdfPage: 125, verified: false },
    ], offset: 5, pageCount: 128, read });
    expect(located[0]).toEqual({ title: 'Lands', page: 92, pdfPage: 71, verified: true });
    expect(located[1].verified).toBe(true);
    expect(Math.abs(located[1].pdfPage - 91)).toBeLessThanOrEqual(1);
    expect(read).not.toHaveBeenCalledWith(71);
  });

  test('does not count from a numbered page far away', async () => {
    const read = vi.fn(async (p) => (p === 10 ? 10 : null));
    const [, far] = await locateArticles({ articles: [{ title: 'A', page: 10 }, { title: 'B', page: 60 }], offset: 0, pageCount: 128, read });
    expect(far.verified).toBe(false);
  });

  test('comes back to an article once a later one shows where the pages are', async () => {
    const read = vi.fn(async (p) => (p >= 50 && p <= 70 ? p + 20 : null));
    const [first, second] = await locateArticles({
      articles: [{ title: 'A', page: 71 }, { title: 'B', page: 60 }], offset: 0, pageCount: 128, read,
    });
    expect(first).toMatchObject({ pdfPage: 51, verified: true });
    expect(second.verified).toBe(false);
  });
});
