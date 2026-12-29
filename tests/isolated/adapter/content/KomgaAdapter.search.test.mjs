import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { KomgaAdapter } from '../../../../__capabilities/content-catalog/server/adapters/providers/readable/komga/KomgaAdapter.mjs';
import { RelevanceScoringService } from '../../../../__capabilities/content-catalog/server/domain/services/RelevanceScoringService.mjs';

const LIBRARIES = [{ id: 'lib-mags', name: 'Magazines' }, { id: 'lib-comics', name: 'Comics' }];
const SERIES = [
  { id: 's-geo', name: 'Sample Geographic', libraryId: 'lib-mags', booksCount: 3 },
  { id: 's-hero', name: 'Hero Comics', libraryId: 'lib-comics', booksCount: 1 },
];
const book = (id, title, series, extra = {}) => ({
  id, name: `${id}.pdf`, seriesId: series.id, seriesTitle: series.name, libraryId: series.libraryId,
  media: { pagesCount: 90, mediaProfile: 'PDF' }, metadata: { title, ...extra },
});
const BOOKS = [
  book('b-1', 'November 1985', SERIES[0], { numberSort: 1 }),
  book('b-2', 'December 1985', SERIES[0], { numberSort: 2 }),
  book('b-3', 'December 1986', SERIES[0], { numberSort: 3 }),
  book('b-4', 'The Geographic Caper', SERIES[1], { numberSort: 1 }),
];

/** A Komga that pages like the real one. */
function komga({ books = BOOKS } = {}) {
  const get = vi.fn(async (address) => {
    const url = new URL(address);
    const page = Number(url.searchParams.get('page') ?? 0);
    const size = Number(url.searchParams.get('size') ?? 20);
    const paged = (rows) => ({ data: { content: rows.slice(page * size, (page + 1) * size), totalElements: rows.length } });
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/libraries') return { data: LIBRARIES };
    if (path === '/series') {
      const library = url.searchParams.get('library_id');
      return paged(SERIES.filter((row) => !library || row.libraryId === library));
    }
    if (path === '/books') return paged(books);
    const inSeries = path.match(/^\/series\/([^/]+)\/books$/);
    if (inSeries) return paged(books.filter((row) => row.seriesId === inSeries[1]));
    const series = path.match(/^\/series\/([^/]+)$/);
    if (series) return { data: SERIES.find((row) => row.id === series[1]) };
    return { data: books.find((row) => row.id === path.split('/').pop()) };
  });
  return { get, post: vi.fn(), patch: vi.fn() };
}
const build = (http = komga()) => new KomgaAdapter({ host: 'http://komga.test', apiKey: 'k' }, { httpClient: http, logger: { warn: vi.fn() } });
const ids = (result) => result.items.map((item) => item.id);

describe('Komga search', () => {
  test('says what it can be asked', () => {
    expect(build().getSearchCapabilities()).toEqual({ canonical: ['text'], specific: ['libraryId', 'komga.libraryId'] });
  });

  test('finds one issue by its series and its date, and the station keeps it', async () => {
    const { items, total } = await build().search({ text: 'sample geographic december 1985' });
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      id: 'komga:b-2', title: 'December 1985', itemType: 'leaf', mediaType: 'document',
      metadata: { type: 'issue', parentTitle: 'Sample Geographic', parentId: 'komga:series:s-geo', contentFormat: 'readable_paged' },
    });
    expect(RelevanceScoringService.score(items[0], 'sample geographic december 1985')).toBeGreaterThan(0);
  });

  test('a series comes before its issues, the newest issue first', async () => {
    expect(ids(await build().search({ text: 'Sample Geographic' }))).toEqual(['komga:series:s-geo', 'komga:b-3', 'komga:b-2', 'komga:b-1']);
  });

  test('an issue whose own title matches comes before those of a series that matches', async () => {
    expect(ids(await build().search({ text: 'geographic' }))).toEqual(['komga:series:s-geo', 'komga:b-4', 'komga:b-3', 'komga:b-2', 'komga:b-1']);
  });

  test('keeps to the libraries asked for', async () => {
    const adapter = build();
    expect(ids(await adapter.search({ text: 'geographic', 'komga.libraryId': 'lib-comics' }))).toEqual(['komga:b-4']);
    expect((await adapter.search({ text: 'geographic', 'komga.libraryId': 'lib-comics, lib-mags' })).total).toBe(5);
  });

  test('a library with no words lists its series', async () => {
    expect(ids(await build().search({ 'komga.libraryId': 'lib-mags' }))).toEqual(['komga:series:s-geo']);
  });

  test('pages through what it found', async () => {
    const found = await build().search({ text: 'geographic', skip: 1, take: 2 });
    expect(ids(found)).toEqual(['komga:b-4', 'komga:b-3']);
    expect(found.total).toBe(5);
  });

  test('a Komga that cannot be read finds nothing, and is asked again next time', async () => {
    const http = komga();
    const answer = http.get.getMockImplementation();
    http.get.mockRejectedValue(new Error('down'));
    const adapter = build(http);
    await expect(adapter.search({ text: 'geographic' })).rejects.toThrow('down');
    http.get.mockImplementation(answer);
    expect((await adapter.search({ text: 'geographic' })).total).toBe(5);
  });

  describe('its index', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    test('is read once for many searches, ahead of the first when asked', async () => {
      const http = komga();
      const adapter = build(http);
      expect(await adapter.prepareSearch()).toEqual({ entries: 6 });
      const calls = http.get.mock.calls.length;
      await adapter.search({ text: 'hero' });
      await adapter.search({ text: 'december' });
      expect(http.get).toHaveBeenCalledTimes(calls);
    });

    test('answers from the old one while a new one is read', async () => {
      const http = komga();
      const adapter = build(http);
      await adapter.prepareSearch();
      const calls = http.get.mock.calls.length;
      vi.advanceTimersByTime(61 * 60 * 1000);
      expect((await adapter.search({ text: 'december' })).total).toBe(2);
      expect(http.get.mock.calls.length).toBeGreaterThan(calls);
    });
  });
});

describe('Komga lists', () => {
  const many = Array.from({ length: 1203 }, (_, n) => book(`m-${n}`, `Issue ${n + 1}`, SERIES[0]));

  test('a series lists every issue, not the first fifty', async () => {
    const items = await build(komga({ books: many })).getList('komga:series:s-geo');
    expect(items).toHaveLength(1203);
    expect(items[0].mediaType).toBe('document');
  });

  test('one page is asked of Komga alone, with the whole count', async () => {
    const http = komga({ books: many });
    const page = await build(http).getListPage('komga:series:s-geo', { skip: 100, take: 50 });
    expect(page.total).toBe(1203);
    expect(page.items[0].id).toBe('komga:m-100');
    expect(page.items).toHaveLength(50);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  test('a page Komga cannot cut, or a list it does not page, is left to the whole list', async () => {
    const adapter = build();
    expect(await adapter.getListPage('komga:series:s-geo', { skip: 10, take: 50 })).toBeNull();
    expect(await adapter.getListPage('komga:', { skip: 0, take: 50 })).toBeNull();
  });

  test('a series and a library know their names', async () => {
    const adapter = build();
    expect(await adapter.getItem('komga:series:s-geo')).toMatchObject({ id: 'komga:series:s-geo', title: 'Sample Geographic', itemType: 'container', childCount: 3 });
    expect(await adapter.getItem('komga:lib:lib-mags')).toMatchObject({ id: 'komga:lib:lib-mags', title: 'Magazines', itemType: 'container' });
    expect(await adapter.getItem('komga:lib:none')).toBeNull();
  });
});
