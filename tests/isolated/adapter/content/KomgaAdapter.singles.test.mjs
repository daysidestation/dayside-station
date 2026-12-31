import { describe, test, expect, vi } from 'vitest';
import { KomgaAdapter } from '../../../../__capabilities/content-catalog/server/adapters/providers/readable/komga/KomgaAdapter.mjs';
import { describeMedia } from '../../../../__capabilities/content-catalog/server/domain/media/describeMedia.mjs';
import { ContentSourceRegistry } from '../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { decideContent } from '../../../../__capabilities/iam/server/domain/contentRules.mjs';
import { validatePageManifest } from '#shared/contracts/reading/pageManifest.mjs';

// A "one-shot": a file that stands alone. Komga still wraps it in a series of one book.
const run = (id, name, title, booksCount) => ({ id, name, libraryId: 'lib', booksCount, oneshot: false, metadata: { title, titleSort: title } });
const single = (id, name, title) => ({ ...run(id, name, title, 1), oneshot: true });
const bookOf = (series, id, title, metadata = {}) => ({
  id, name: `${series.name} file`, seriesId: series.id, seriesTitle: series.metadata.title, libraryId: 'lib', oneshot: series.oneshot,
  media: { pagesCount: 2, mediaProfile: 'PDF' }, metadata: { title, number: '1', numberSort: 1, summary: '', tags: [], ...metadata },
});

const APPLE = single('s-apple', '04 - Apple Rag', 'Apple Rag');
const MONTHLY = run('s-monthly', 'monthly_scans', 'Middle Monthly', 2);
const ZEBRA = single('s-zebra', '01 - Zebra Waltz', 'Zebra Waltz');
const SERIES = [ZEBRA, MONTHLY, APPLE];
const BOOKS = [
  bookOf(ZEBRA, 'b-zebra', 'Zebra Waltz'),
  bookOf(MONTHLY, 'b-may', 'May'),
  bookOf(MONTHLY, 'b-june', 'June', { number: '2', numberSort: 2 }),
  bookOf(APPLE, 'b-apple', 'Apple Rag', { summary: 'From an example songbook.', tags: ['sheet music', 'ragtime'] }),
];

const holds = (condition, book) => {
  if (condition.allOf) return condition.allOf.every((part) => holds(part, book));
  if (condition.anyOf) return condition.anyOf.some((part) => holds(part, book));
  if (condition.libraryId) return book.libraryId === condition.libraryId.value;
  if (condition.seriesId) return book.seriesId === condition.seriesId.value;
  if (condition.oneShot) return book.oneshot === (condition.oneShot.operator === 'isTrue');
  throw new Error('unknown condition');
};

/** A Komga that sorts, filters and pages like the real one. */
function komga({ series = SERIES, books = BOOKS } = {}) {
  const paged = (url, rows) => {
    const page = Number(url.searchParams.get('page') ?? 0);
    const size = Number(url.searchParams.get('size') ?? 20);
    return { data: { content: rows.slice(page * size, (page + 1) * size), totalElements: rows.length } };
  };
  const get = vi.fn(async (address) => {
    const url = new URL(address);
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/series') {
      const sorted = url.searchParams.get('sort') === 'metadata.titleSort,asc';
      return paged(url, sorted ? [...series].sort((a, b) => a.metadata.titleSort.localeCompare(b.metadata.titleSort)) : series);
    }
    if (path === '/books') return paged(url, books);
    const [, kind, id, part] = path.split('/');
    if (kind === 'series' && part === 'books') return paged(url, books.filter((row) => row.seriesId === id));
    if (part === 'pages') return { data: [{ number: 1 }, { number: 2 }] };
    const row = (kind === 'series' ? series : books).find((entry) => entry.id === id);
    if (!row) throw new Error('404');
    return { data: row };
  });
  const post = vi.fn(async (address, body) => {
    const url = new URL(address);
    if (url.pathname !== '/api/v1/books/list') throw new Error('404');
    return paged(url, books.filter((row) => holds(body.condition, row)));
  });
  return { get, post, patch: vi.fn() };
}
const build = (http = komga(), logger = { warn: vi.fn() }) => new KomgaAdapter({ host: 'http://komga.test', apiKey: 'k' }, { httpClient: http, logger });
const ids = (items) => items.map((item) => item.id);
const requests = (http) => http.get.mock.calls.length + http.post.mock.calls.length;

describe('a Komga library with single items', () => {
  test('lists series and single items in one order by title, each single item as the book itself', async () => {
    const http = komga();
    const items = await build(http).getList('komga:lib:lib');
    expect(items.map(({ id, title, itemType }) => [id, title, itemType])).toEqual([
      ['komga:b-apple', 'Apple Rag', 'leaf'],
      ['komga:series:s-monthly', 'Middle Monthly', 'container'],
      ['komga:b-zebra', 'Zebra Waltz', 'leaf'],
    ]);
    expect(items[0]).toMatchObject({ mediaType: 'document', thumbnail: '/api/v1/proxy/komga/api/v1/books/b-apple/thumbnail', metadata: { contentFormat: 'readable_paged' } });
    expect(requests(http)).toBe(2);
  });

  test('a page keeps the order and the whole count, for two requests', async () => {
    const http = komga();
    const adapter = build(http);
    const first = await adapter.getListPage('komga:lib:lib', { skip: 0, take: 2 });
    expect(ids(first.items)).toEqual(['komga:b-apple', 'komga:series:s-monthly']);
    expect(first.total).toBe(3);
    expect(requests(http)).toBe(2);
    const second = await adapter.getListPage('komga:lib:lib', { skip: 2, take: 2 });
    expect(ids(second.items)).toEqual(['komga:b-zebra']);
  });

  test('thousands of single items are never asked for one by one', async () => {
    const series = Array.from({ length: 2300 }, (_, n) => single(`s-${n}`, `${n} - file`, `Piece ${String(n).padStart(4, '0')}`));
    const books = series.map((row, n) => bookOf(row, `b-${n}`, row.metadata.title));
    const http = komga({ series, books });
    const items = await build(http).getList('komga:lib:lib');
    expect(items).toHaveLength(2300);
    expect(items.every((item) => item.itemType === 'leaf')).toBe(true);
    expect(requests(http)).toBe(6);

    http.get.mockClear();
    http.post.mockClear();
    const page = await build(http).getListPage('komga:lib:lib', { skip: 0, take: 1000 });
    expect(page.items.every((item) => item.itemType === 'leaf')).toBe(true);
    expect(requests(http)).toBe(6);
    expect(Math.max(...http.post.mock.calls.map(([, body]) => body.condition.anyOf.length))).toBe(200);
  });

  test('a library of series alone asks nothing more', async () => {
    const http = komga({ series: [MONTHLY] });
    expect(ids(await build(http).getList('komga:lib:lib'))).toEqual(['komga:series:s-monthly']);
    expect(http.post).not.toHaveBeenCalled();
  });

  test('when the books cannot be looked up, the library still lists, by title', async () => {
    const http = komga();
    http.post.mockRejectedValue(new Error('down'));
    const logger = { warn: vi.fn() };
    const adapter = build(http, logger);
    expect((await adapter.getList('komga:lib:lib')).map(({ title }) => title)).toEqual(['Apple Rag', 'Middle Monthly', 'Zebra Waltz']);
    expect((await adapter.getListPage('komga:lib:lib', { skip: 0, take: 2 })).items[0]).toMatchObject({ id: 'komga:series:s-apple', title: 'Apple Rag' });
    expect(logger.warn).toHaveBeenCalledWith('komga.single_items.failed', expect.objectContaining({ error: 'down' }));
  });
});

describe('searching single items', () => {
  test('finds one once, as itself', async () => {
    const { items, total } = await build().search({ text: 'zebra' });
    expect(ids(items)).toEqual(['komga:b-zebra']);
    expect(total).toBe(1);
  });

  test('a series is found by its title, not its file name', async () => {
    expect((await build().search({ text: 'middle' })).items[0]).toMatchObject({ id: 'komga:series:s-monthly', title: 'Middle Monthly' });
    expect((await build().search({ text: 'scans' })).total).toBe(0);
  });

  test('a library with no words lists both, in the order of its list', async () => {
    const { items, total } = await build().search({ 'komga.libraryId': 'lib' });
    expect(ids(items)).toEqual(['komga:b-apple', 'komga:series:s-monthly', 'komga:b-zebra']);
    expect(total).toBe(3);
  });
});

describe('one single item', () => {
  test('its old series address opens the piece', async () => {
    const adapter = build();
    const item = await adapter.getItem('komga:series:s-apple');
    expect(item).toMatchObject({ id: 'komga:b-apple', title: 'Apple Rag', manifestUrl: '/api/v1/content/manifest/komga/b-apple' });
    expect(item.isReadable()).toBe(true);
    expect(ids(await adapter.resolveReadables('komga:series:s-apple'))).toEqual(['komga:b-apple']);
    const manifest = await adapter.getPageManifest('komga:series:s-apple');
    expect(validatePageManifest(manifest)).toEqual({ valid: true, errors: [] });
    expect(manifest).toEqual(await adapter.getPageManifest('komga:b-apple'));
  });

  test('the address of a real series has no pages, and still opens as a list', async () => {
    await expect(build().getPageManifest('komga:series:s-monthly')).rejects.toThrow('Not a Komga book id');
    expect(await build().getItem('komga:series:s-monthly')).toMatchObject({ title: 'Middle Monthly', itemType: 'container' });
  });

  test('has no series above it and no words of an issue', async () => {
    const adapter = build();
    const opened = await adapter.getItem('komga:b-apple');
    const [listed] = await adapter.getList('komga:lib:lib');
    for (const item of [opened, listed]) {
      expect(item.metadata.type).toBe('document');
      for (const field of ['parentId', 'parentType', 'parentTitle', 'number']) expect(item.metadata).not.toHaveProperty(field);
      const { terms } = describeMedia(item);
      expect(terms).toMatchObject({ unit: 'document', units: 'documents', next: 'Next', ordinal: null });
      expect(JSON.stringify(terms)).not.toMatch(/issue|series/i);
    }
    expect(await adapter.getPageManifest('komga:b-apple')).not.toHaveProperty('series');
    expect(await adapter.resolveSiblings('komga:b-apple')).toEqual({ parent: null, items: [] });
  });

  test('an issue keeps its series, by the title Komga has for it', async () => {
    const adapter = build();
    expect((await adapter.getItem('komga:b-june')).metadata).toMatchObject({ type: 'issue', parentId: 'komga:series:s-monthly', parentTitle: 'Middle Monthly', number: '2' });
    expect((await adapter.resolveSiblings('komga:b-june')).parent).toEqual({ id: 'komga:series:s-monthly', title: 'Middle Monthly' });
  });

  test('a series that could not be read is not a series without other issues', async () => {
    const offline = Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
    const adapter = new KomgaAdapter({ host: 'https://example.org', apiKey: 'test' }, { httpClient: { get: vi.fn().mockRejectedValue(offline), post: vi.fn().mockRejectedValue(offline) } });
    await expect(adapter.resolveSiblings('komga:b-june')).rejects.toThrow('offline');
  });

  test('its summary and tags are where a Plex item has them; none leaves the fields out', async () => {
    const adapter = build();
    const [listed, , bare] = await adapter.getList('komga:lib:lib');
    for (const item of [await adapter.getItem('komga:b-apple'), listed]) {
      expect(item.metadata).toMatchObject({ summary: 'From an example songbook.', labels: ['sheet music', 'ragtime'] });
    }
    expect(bare.metadata).not.toHaveProperty('summary');
    expect(bare.metadata).not.toHaveProperty('labels');
  });
});

describe('a role that is limited to some content', () => {
  const limited = (rules) => {
    const registry = new ContentSourceRegistry({
      currentAccess: () => ({ labels: [...rules.labels ?? [], ...rules.blockLabels ?? []], decide: (facts) => decideContent([rules], facts) }),
    });
    registry.register(build(), { category: 'readable' });
    return registry.get('komga');
  };
  /** What each way in answers: the list, one page of it (the whole list when it is not paged), a search, and three addresses. */
  const seen = async (rules) => {
    const source = limited(rules);
    const list = ids(await source.getList('komga:lib:lib'));
    const page = await source.getListPage('komga:lib:lib', { skip: 0, take: 10 });
    const opened = [];
    for (const id of ['komga:b-apple', 'komga:series:s-apple', 'komga:b-june']) if (await source.getItem(id)) opened.push(id);
    return { list, paged: page ? ids(page.items) : list, found: ids((await source.search({ 'komga.libraryId': 'lib' })).items), opened };
  };
  const APPLE_ROW = 'komga:b-apple';
  const all = [APPLE_ROW, 'komga:series:s-monthly', 'komga:b-zebra'];
  const everywhere = (rows, opened) => ({ list: rows, paged: rows, found: rows, opened });
  const bothApples = [APPLE_ROW, 'komga:series:s-apple'];

  test('a library rule shows its single items and issues, and another library hides them', async () => {
    expect(await seen({ libraries: ['lib'] })).toEqual(everywhere(all, [...bothApples, 'komga:b-june']));
    expect(await seen({ libraries: ['other'] })).toEqual(everywhere([], []));
  });

  test('an item rule naming the old series address still shows the piece, and nothing else', async () => {
    expect(await seen({ items: ['komga:series:s-apple'] })).toEqual(everywhere([APPLE_ROW], bothApples));
    expect(await seen({ items: ['komga:b-apple'] })).toEqual(everywhere([APPLE_ROW], bothApples));
    expect(await seen({ items: ['komga:series:s-monthly'] })).toEqual(everywhere(['komga:series:s-monthly'], ['komga:b-june']));
  });

  test('a tag shows or hides an item, and one without tags is not blocked', async () => {
    expect(await seen({ labels: ['ragtime'] })).toEqual(everywhere([APPLE_ROW], bothApples));
    expect(await seen({ unrestricted: true, blockLabels: ['ragtime'] })).toEqual(everywhere(all.slice(1), ['komga:b-june']));
  });

  test('a page is never cut before the limits, so no hidden item is counted', async () => {
    expect(await limited({ items: ['komga:b-apple'] }).getListPage('komga:lib:lib', { skip: 0, take: 2 })).toBeNull();
  });
});
