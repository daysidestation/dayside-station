import { describe, it, expect, vi } from 'vitest';
import { QueryTitlesService } from './QueryTitlesService.mjs';
import { limitFactsOf } from '../adapters/CallerContent.mjs';

const deadline = {
  run(work, { timeoutMs, message }) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  },
};
const never = () => new Promise(() => {});
const later = (ms, value) => new Promise((resolve) => { setTimeout(resolve, ms, value); });
const row = (id, extra = {}) => ({
  id, title: `Title ${id}`, thumbnail: `/${id}.jpg`, metadata: { type: 'movie', ...extra },
});
const ids = (answer) => answer.titles.map(({ id }) => id);

/** `lists`: id → rows, null (no such list), an Error, or a function answering one of them. */
function setup({ items, lists = {}, pages = {}, described = {}, found = {}, films, limits } = {}) {
  const contentCatalog = {
    resolveSource: vi.fn((source, id) => (source === 'app' ? null : { source, localId: id.slice(source.length + 1) })),
    readList: vi.fn(async (_, id) => {
      const answer = typeof lists[id] === 'function' ? await lists[id]() : lists[id];
      if (answer instanceof Error) throw answer;
      return answer ?? null;
    }),
    getListPage: vi.fn(async (_, id, { skip, take }) => {
      const all = pages[id];
      return all ? { items: all.slice(skip, skip + take), total: all.length } : null;
    }),
    findItem: vi.fn(async (_, id) => found[id] ?? (described[id] ? { item: described[id], presence: 'found' } : { item: null, presence: 'missing' })),
  };
  const logger = { warn: vi.fn(), debug: vi.fn() };
  const service = new QueryTitlesService({
    savedQueries: { getQuery: (name) => (name === 'sample' ? { title: 'Sample', items } : null) },
    contentCatalog, films, factsOf: limitFactsOf, deadline, logger, limits,
  });
  return { service, contentCatalog, logger };
}
const poster = (id, title = `Described ${id}`) => ({ id, title, thumbnail: `/${id}.jpg`, metadata: { type: 'movie' } });

describe('QueryTitlesService: the lines', () => {
  it('answers null for a query that does not exist', async () => {
    expect(await setup().service.titlesOf('nothing')).toBeNull();
  });

  it('titles: the chosen ones, described by id, in their order', async () => {
    const { service } = setup({
      items: [{ type: 'titles', ids: ['films:2', 'films:1'] }], described: { 'films:1': poster('films:1'), 'films:2': poster('films:2') },
    });
    expect(await service.titlesOf('sample')).toEqual({
      title: 'Sample',
      titles: [
        { id: 'films:2', title: 'Described films:2', type: 'movie', parentTitle: null, art: { url: '/films:2.jpg', shape: 'tall' }, facts: {} },
        { id: 'films:1', title: 'Described films:1', type: 'movie', parentTitle: null, art: { url: '/films:1.jpg', shape: 'tall' }, facts: {} },
      ],
      lines: [{ type: 'titles', count: 2, ids: ['films:2', 'films:1'] }], missing: [], failed: [],
    });
  });

  it('list: everything in it, with the picture and shape the source gives, and no lookup per title', async () => {
    const { service, contentCatalog } = setup({
      items: [{ type: 'list', id: 'music:9' }],
      lists: { 'music:9': [row('music:1', { type: 'album', parentTitle: 'A Band' }), { ...row('music:2', { type: 'album' }), thumbnail: null }] },
    });
    const answer = await service.titlesOf('sample');
    expect(answer.titles).toEqual([
      { id: 'music:1', title: 'Title music:1', type: 'album', parentTitle: 'A Band', art: { url: '/music:1.jpg', shape: 'square' }, facts: {} },
      { id: 'music:2', title: 'Title music:2', type: 'album', parentTitle: null, art: { url: null, shape: 'square' }, facts: {} },
    ]);
    expect(contentCatalog.findItem).not.toHaveBeenCalled();
  });

  it('list: a menu\'s entries have no picture, so each is described by id and keeps the menu\'s name', async () => {
    const { service } = setup({
      items: [{ type: 'list', id: 'menu:sample' }],
      lists: { 'menu:sample': { children: [{ id: 'films:1', title: 'Our name for it', metadata: {} }, { id: 'app:clock', title: 'Clock', metadata: {} }] } },
      described: { 'films:1': poster('films:1') },
    });
    const answer = await service.titlesOf('sample');
    expect(answer.titles).toEqual([
      { id: 'films:1', title: 'Our name for it', type: 'movie', parentTitle: null, art: { url: '/films:1.jpg', shape: 'tall' }, facts: {} },
      { id: 'app:clock', title: 'Clock', type: null, parentTitle: null, art: { url: null, shape: 'square' }, facts: {} },
    ]);
    expect(answer.failed).toEqual([]);
  });

  it('list: a menu entry with a picture of its own keeps it, in the frame of what it is', async () => {
    const { service } = setup({
      items: [{ type: 'list', id: 'menu:sample' }],
      lists: { 'menu:sample': [{ id: 'films:1', title: 'Our name', thumbnail: '/ours.jpg', metadata: {} }] },
      described: { 'films:1': poster('films:1') },
    });
    expect((await service.titlesOf('sample')).titles).toEqual([
      { id: 'films:1', title: 'Our name', type: 'movie', parentTitle: null, art: { url: '/ours.jpg', shape: 'tall' }, facts: {} },
    ]);
  });

  it('newest: the last of each, in two small reads', async () => {
    const issues = [1, 2, 3].map((n) => row(`comics:${n}`, { type: 'issue', parentTitle: 'A Monthly' }));
    const { service, contentCatalog } = setup({
      items: [{ type: 'newest', ids: ['comics:series:a', 'comics:series:b', 'comics:series:c'] }],
      pages: { 'comics:series:a': issues, 'comics:series:b': [row('comics:9')], 'comics:series:c': [] },
    });
    const answer = await service.titlesOf('sample');
    expect(ids(answer)).toEqual(['comics:3', 'comics:9']);
    expect(answer.titles[0].parentTitle).toBe('A Monthly');
    expect(answer.failed).toEqual([]);
    expect(contentCatalog.getListPage.mock.calls.filter(([, id]) => id === 'comics:series:a').map(([, , page]) => page))
      .toEqual([{ skip: 0, take: 1 }, { skip: 2, take: 1 }]);
    expect(contentCatalog.readList).not.toHaveBeenCalled();
  });

  it('newest: a source that does not page is read whole', async () => {
    const { service } = setup({ items: [{ type: 'newest', ids: ['shows:1'] }], lists: { 'shows:1': [row('shows:2'), row('shows:3')] } });
    expect(ids(await service.titlesOf('sample'))).toEqual(['shows:3']);
  });

  it('keeps the facts a content limit asks for, from the row or from the item its source describes', async () => {
    const { service, contentCatalog } = setup({
      items: [{ type: 'list', id: 'comics:series:a' }, { type: 'list', id: 'menu:sample' }],
      lists: {
        'comics:series:a': [row('comics:1', { type: 'issue', libraryId: 'lib-1', seriesId: 'a', parentId: 'comics:series:a', pageCount: 9 })],
        'menu:sample': [{ id: 'films:1', title: 'Our name', metadata: { libraryId: 'menus' } }],
      },
      described: { 'films:1': { ...poster('films:1'), metadata: { type: 'movie', librarySectionID: 6, contentRating: 'PG', labels: ['kids'], people: [{ name: 'Ada', role: 'x' }] } } },
    });
    const { titles } = await service.titlesOf('sample');
    expect(titles.map(({ facts }) => facts)).toEqual([
      { librarySectionID: 'lib-1', parentId: 'comics:series:a', metadata: { seriesId: 'a' } },
      { librarySectionID: 6, contentRating: 'PG', labels: ['kids'], people: [{ name: 'Ada', role: 'x' }] },
    ]);
    expect(contentCatalog.findItem).toHaveBeenCalledWith(expect.anything(), 'films:1', { contents: false });
  });

  it('films: passes the rule on and takes what comes', async () => {
    const read = vi.fn(async () => ({ items: [row('films:1')] }));
    const { service } = setup({ items: [{ type: 'films', library: 6, notPlayedFor: 365, ratings: ['G'] }], films: { source: 'films', read } });
    expect(ids(await service.titlesOf('sample'))).toEqual(['films:1']);
    expect(read).toHaveBeenCalledWith({ libraryId: 6, notPlayedFor: 365, ratings: ['G'], newest: null });
  });

  it('says what fills a query, naming no list, without reading a source', () => {
    const items = [{ type: 'list', id: 'films:secret' }, { type: 'list', id: 'films:b' }, { type: 'films', library: 6, newest: 24, ratings: ['G', 'PG'] },
      { type: 'films', library: 6, notPlayedFor: 365 }, { type: 'newest', ids: ['c:1'] }, { type: 'titles', ids: ['c:2'] }, { type: 'other' }];
    const { service, contentCatalog } = setup({ items });
    expect(service.fillOf('sample')).toEqual({ lines: items, words: [
      'Everything in the chosen lists', 'The newest films', 'Films last played more than 365 days ago',
      'The newest of each chosen series', 'Chosen titles',
    ] });
    expect(service.fillOf('nothing')).toBeNull();
    expect(contentCatalog.resolveSource).not.toHaveBeenCalled();
  });

  it('films: the newest, which no film can be together with not played for', async () => {
    const read = vi.fn(async () => ({ items: [row('films:1')] }));
    const { service } = setup({
      items: [{ type: 'films', library: 6, newest: 24 }, { type: 'films', library: 6, newest: 24, notPlayedFor: 365 }], films: { source: 'films', read },
    });
    expect((await service.titlesOf('sample')).failed).toEqual([{ type: 'films', id: null, source: null, reason: 'unsupported' }]);
    expect(read.mock.calls).toEqual([[{ libraryId: 6, notPlayedFor: null, ratings: null, newest: 24 }]]);
  });

  it('lines together: in the order of the lines, each title once, each line counted whole', async () => {
    const { service } = setup({
      items: [{ type: 'titles', ids: ['films:3'] }, { type: 'list', id: 'films:a' }, { type: 'list', id: 'films:b' }],
      described: { 'films:3': poster('films:3') },
      lists: { 'films:a': () => later(20, [row('films:1'), row('films:3')]), 'films:b': [row('films:1'), row('films:2')] },
    });
    const answer = await service.titlesOf('sample');
    expect(ids(answer)).toEqual(['films:3', 'films:1', 'films:2']);
    expect(answer.lines.map(({ type, count }) => ({ type, count }))).toEqual([{ type: 'titles', count: 1 }, { type: 'list', count: 2 }, { type: 'list', count: 2 }]);
  });

  it('describe: ids alone, for a display\'s pins', async () => {
    const { service } = setup({ described: { 'films:1': poster('films:1') } });
    expect(await service.describe(['films:1', 'films:8'])).toMatchObject({ titles: [{ id: 'films:1' }], missing: ['films:8'], failed: [] });
  });
});

describe('QueryTitlesService: what could not be read', () => {
  it('names a failed source and keeps the others', async () => {
    const { service, logger } = setup({
      items: [{ type: 'list', id: 'comics:a' }, { type: 'films', library: 6 }, { type: 'list', id: 'music:b' }],
      lists: { 'comics:a': new Error('down'), 'music:b': [row('music:1')] },
      films: { source: 'films', read: async () => { throw new Error('down'); } },
    });
    const answer = await service.titlesOf('sample');
    expect(ids(answer)).toEqual(['music:1']);
    expect(answer.failed).toEqual([
      { type: 'list', id: 'comics:a', source: 'comics', reason: 'unreachable' },
      { type: 'films', id: null, source: 'films', reason: 'unreachable' },
    ]);
    expect(logger.warn).toHaveBeenCalledWith('content.query_titles.incomplete', expect.objectContaining({ query: 'sample', titles: 1 }));
    expect(logger.debug).toHaveBeenCalledWith('content.query_titles.read_failed', { source: 'comics', reason: 'unreachable' });
  });

  it('logs the display it was read for when that is said, and no title', async () => {
    const { service, logger } = setup({ items: [{ type: 'list', id: 'comics:a' }], lists: { 'comics:a': new Error('down: comics:a') } });
    const lines = [{ type: 'list', id: 'comics:a' }];
    for (const read of [() => service.titlesOf('sample', { display: 'plain' }), () => service.titlesIn(lines, { display: 'plain' }), () => service.titlesIn(lines)]) await read();
    const said = logger.debug.mock.calls.filter(([event]) => event.endsWith('read_failed')).map(([, data]) => data);
    expect(said).toEqual([...Array(2).fill({ source: 'comics', reason: 'unreachable', display: 'plain' }), { source: 'comics', reason: 'unreachable' }]);
  });

  it('an empty list is no failure, and a list that is gone is missing', async () => {
    const { service } = setup({ items: [{ type: 'list', id: 'films:empty' }, { type: 'list', id: 'films:gone' }], lists: { 'films:empty': [] } });
    expect(await service.titlesOf('sample')).toMatchObject({ titles: [], missing: ['films:gone'], failed: [] });
  });

  it('a title nobody could describe: gone is missing, no answer is a failure', async () => {
    const { service } = setup({
      items: [{ type: 'titles', ids: ['films:gone', 'comics:1', 'films:late'] }],
      found: { 'comics:1': { item: null, presence: 'unreachable' }, 'films:late': { item: row('films:late'), presence: 'found' } },
    });
    const answer = await service.titlesOf('sample');
    expect(answer.titles).toEqual([
      { id: 'films:late', title: 'Title films:late', type: 'movie', parentTitle: null, art: { url: '/films:late.jpg', shape: 'tall' }, facts: {} },
    ]);
    expect(answer.missing).toEqual(['films:gone']);
    expect(answer.failed).toEqual([{ type: 'titles', id: 'comics:1', source: 'comics', reason: 'unreachable' }]);
  });

  it('a menu entry whose source is down keeps its name, and the failure is named', async () => {
    const { service } = setup({
      items: [{ type: 'list', id: 'menu:sample' }],
      lists: { 'menu:sample': [{ id: 'films:1', title: 'Our name', metadata: {} }, { id: 'films:2', title: 'Removed', metadata: {} }] },
      found: { 'films:1': { item: null, presence: 'unreachable' } },
    });
    const answer = await service.titlesOf('sample');
    expect(answer.titles).toEqual([{ id: 'films:1', title: 'Our name', type: null, parentTitle: null, art: { url: null, shape: 'square' }, facts: {} }]);
    expect(answer.missing).toEqual(['films:2']);
    expect(answer.failed).toEqual([{ type: 'list', id: 'films:1', source: 'films', reason: 'unreachable' }]);
  });

  it('a line it does not know is named', async () => {
    const { service } = setup({ items: [{ type: 'surprise' }, { type: 'films', library: 6 }] });
    expect((await service.titlesOf('sample')).failed).toEqual([
      { type: 'surprise', id: null, source: null, reason: 'unsupported' },
      { type: 'films', id: null, source: null, reason: 'unsupported' },
    ]);
  });
});

describe('QueryTitlesService: limits', () => {
  it('a source that never answers costs the build its time limit, and only its own titles', async () => {
    const { service } = setup({
      items: [{ type: 'list', id: 'slow:1' }, { type: 'list', id: 'menu:a' }],
      lists: { 'slow:1': never, 'menu:a': [{ id: 'films:1', title: 'One', metadata: {} }] },
      described: { 'films:1': poster('films:1') }, limits: { buildMs: 60 },
    });
    const answer = await service.titlesOf('sample');
    expect(answer.titles[0].art.url).toBe('/films:1.jpg');
    expect(answer.failed).toEqual([{ type: 'list', id: 'slow:1', source: 'slow', reason: 'timeout' }]);
  });

  it('reads at once are limited per source, and a source with every place taken holds up no other', async () => {
    let active = 0;
    let most = 0;
    const read = async () => {
      active += 1; most = Math.max(most, active);
      await later(10); active -= 1;
      return [row(`busy:${most}`)];
    };
    const busy = Array.from({ length: 9 }, (_, n) => `busy:list${n}`);
    const { service } = setup({
      items: [
        ...busy.map((id) => ({ type: 'list', id })),
        ...['a', 'b', 'c'].map((n) => ({ type: 'list', id: `slow:${n}` })), { type: 'list', id: 'quick:1' },
      ],
      lists: { ...Object.fromEntries(busy.map((id) => [id, read])), 'slow:a': never, 'slow:b': never, 'slow:c': never, 'quick:1': [row('quick:2')] },
      limits: { buildMs: 300, readsPerSource: 2 },
    });
    const answer = await service.titlesOf('sample');
    expect(most).toBe(2);
    expect(ids(answer)).toContain('quick:2');
    expect(answer.failed.map(({ id, reason }) => [id, reason])).toEqual([['slow:a', 'timeout'], ['slow:b', 'timeout'], ['slow:c', 'timeout']]);
  });

  it('one read that hangs gives its place to the next of its source before the build ends', async () => {
    const { service } = setup({
      items: [{ type: 'list', id: 'films:hangs' }, { type: 'list', id: 'films:fine' }],
      lists: { 'films:hangs': never, 'films:fine': [row('films:1')] }, limits: { buildMs: 2000, readMs: 30, readsPerSource: 1 },
    });
    const answer = await service.titlesOf('sample');
    expect(ids(answer)).toEqual(['films:1']);
    expect(answer.failed).toHaveLength(1);
  });

  it('places are given back: the next build reads as the first did', async () => {
    const lists = { 'films:a': never };
    const { service } = setup({ items: [{ type: 'list', id: 'films:a' }, { type: 'list', id: 'films:b' }], lists, limits: { buildMs: 40, readsPerSource: 1 } });
    await service.titlesOf('sample');
    lists['films:a'] = [row('films:1')];
    lists['films:b'] = [row('films:2')];
    expect(ids(await service.titlesOf('sample'))).toEqual(['films:1', 'films:2']);
  });
});
