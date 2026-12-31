import { describe, it, expect, vi } from 'vitest';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';
import { QueryPlay } from './QueryPlay.mjs';
import { QueryAnswers } from './QueryAnswers.mjs';
import { QueryGatherer } from './QueryGatherer.mjs';
import { createTitleSources } from './titleSources.mjs';
import { isUnopened } from '../../domain/queries/unopened.mjs';
import { cardNode, groupNode, titleNode } from '../../domain/queries/nodes.mjs';

const moment = { now: new Date('2026-12-30T20:00:00Z'), timeZone: 'America/Los_Angeles' };
const t = (id, more = {}) => titleNode({ id, art: { url: null, shape: 'wide' }, ...more });
/** One that stands for all it holds. */
const all = (id) => t(id, { whole: true });
const deadline = { run: (work) => work };
const EPISODES = { 'plex:3': ['plex:31', 'plex:32'], 'plex:1': ['plex:1'], 'plex:down': [] };
const contentCatalog = {
  plays: ({ source }, type) => source !== 'books' && type !== 'comic',
  resolveSource: (source, localId) => (source === 'app' ? null : { source, localId }),
  resolvePlayables: vi.fn(async ({ source, localId }) => {
    if (localId === 'broken') throw new Error('down');
    if (localId === 'slow') return new Promise(() => {});
    return EPISODES[`${source}:${localId}`].map((id) => ({ id }));
  }),
};
const result = (nodes, more = {}) => ({ query: { id: 'q', title: 'Q' }, nodes, ordered: false, pending: false, failed: [], ...more });
const playing = (answered, more = {}) => {
  const answers = { answer: vi.fn(async () => answered) };
  return { answers, play: new QueryPlay({ answers, contentCatalog, deadline, logger: {}, ...more }) };
};
const ids = ({ items }) => items.map(({ id }) => id);

describe('a query for a player', () => {
  it('shows cards as slides, lays groups flat, and opens what stands for all it holds', async () => {
    const photo = { id: 'photos:1' };
    const slide = { id: 'titlecard:q:0' };
    const { play } = playing(result([
      cardNode({ id: slide.id, role: 'opening', content: {}, play: slide }), all('plex:3'), groupNode({ id: 'g', nodes: [t('photos:1', { play: photo }), all('plex:1')] }),
    ], { audio: { queue: ['plex:9'] }, ordered: true }));
    const played = await play.play('q', moment);
    expect(played).toEqual({
      query: { id: 'q', title: 'Q' }, items: [slide, { id: 'plex:31' }, { id: 'plex:32' }, photo, { id: 'plex:1' }],
      audio: { queue: ['plex:9'] }, ordered: true, inOrder: false, pending: false, failed: [], unplayable: [],
    });
    expect(played.items[3]).toBe(photo);
  });

  it('leaves any other title for its turn, with what a content limit reads of it', async () => {
    const facts = { contentRating: 'PG', parentId: 'plex:8', metadata: { seriesId: 's' } };
    const { play } = playing(result([t('plex:3', { title: 'A series', type: 'show', parentTitle: 'Of', art: { url: '/3.jpg', shape: 'tall' }, facts }), t('plex:1')]));
    contentCatalog.resolvePlayables.mockClear();
    const { items, inOrder } = await play.play('q', moment);
    expect(items[0]).toEqual({
      id: 'plex:3', localId: '3', source: 'plex', title: 'A series', thumbnail: '/3.jpg', unopened: true,
      metadata: { contentRating: 'PG', parentId: 'plex:8', seriesId: 's', type: 'show', parentTitle: 'Of' },
    });
    expect(items.map(isUnopened)).toEqual([true, true]);
    expect(inOrder).toBe(true);
    expect(contentCatalog.resolvePlayables).not.toHaveBeenCalled();
  });

  it('knows by the type what plays nothing, and calls that no failure', async () => {
    const warn = vi.fn();
    const { play } = playing(result([t('plex:4', { type: 'comic' }), t('books:1')]), { logger: { warn } });
    expect(await play.play('q', moment)).toMatchObject({ items: [], inOrder: false, failed: [], unplayable: ['plex:4', 'books:1'] });
    expect(warn).not.toHaveBeenCalled();
  });

  it('names what could not be read or opened, what opened to nothing, and what plays nothing', async () => {
    const before = { type: 'list', id: 'menu:x', source: 'list', reason: 'timeout' };
    const { play } = playing(result([all('plex:broken'), t('app:clock'), t('books:1'), all('plex:down'), all('plex:1')], { failed: [before], pending: true }));
    expect(await play.play('q', moment)).toMatchObject({
      items: [{ id: 'plex:1' }], unplayable: ['app:clock', 'books:1'], pending: true,
      failed: [before, { id: 'plex:broken', reason: 'unreachable' }, { id: 'plex:down', reason: 'empty' }],
    });
  });

  it('plays what could be read of a title, and names that it is a part', async () => {
    const catalog = { ...contentCatalog, resolvePlayables: vi.fn(async () => Object.assign([{ id: 'plex:31' }], { incomplete: true })) };
    const { play } = playing(result([all('plex:3')]), { contentCatalog: catalog });
    expect(await play.play('q', moment)).toMatchObject({ items: [{ id: 'plex:31' }], failed: [{ type: 'open', id: 'plex:3', reason: 'partial' }] });
    // The source is to say when it could not be read.
    expect(catalog.resolvePlayables.mock.calls[0][2]).toEqual({ strict: true });
  });

  it('is null when there is no such query', async () => {
    expect(await playing(null).play.play('q', moment)).toBeNull();
  });

  it('waits for what plays as long as that takes, and has no clock of its own', async () => {
    const run = vi.fn((work) => work);
    const { answers, play } = playing(result([all('plex:1')]), { deadline: { run } });
    expect(ids(await play.play('q', moment))).toEqual(['plex:1']);
    expect(answers.answer.mock.calls[0][3]).toEqual({ limits: { wholeMs: Infinity, factsMs: Infinity } });
    expect(run).not.toHaveBeenCalled();
  });

  it('a photo source that needs longer than a shelf waits gives all it has, and so does every title of a show', async () => {
    const late = (value) => new Promise((resolve) => { setTimeout(() => resolve(value), 60); });
    const files = { q: { items: [{ type: 'photos' }, { type: 'films' }, ...Array.from({ length: 9 }, (_, i) => ({ type: 'plex', contentId: `plex:${i}` }))] } };
    const catalog = { ...contentCatalog, findItem: (_r, id) => late({ presence: 'found', item: { id, title: id } }), resolvePlayables: ({ localId }) => late([{ id: `plex:${localId}` }]) };
    const sources = {
      ...createTitleSources({ contentCatalog: catalog, factsOf: () => ({}) }),
      photos: { find: async (_entry, _moment, { read }) => ({ nodes: (await read('photos', () => late([t('photos:1', { play: { id: 'photos:1' } })]), { whole: true })).value ?? [], failed: [], missing: [] }) },
      films: { find: async (_entry, _moment, { read }) => ({ nodes: [], missing: [], failed: [{ type: 'films', id: null, source: 'films', ...await read('films', () => late([])) }] }) },
    };
    const wait = new NodePromiseDeadline();
    const gatherer = new QueryGatherer({ sources: { ...sources, plex: sources.named }, savedQueries: { getQuery: (name) => files[name] }, deadline: wait, logger: {}, limits: { buildMs: 20, readMs: 20 } });
    const callerContent = { limited: () => true, permitted: (rows) => late(rows), unrestricted: (work) => work() };
    const answers = new QueryAnswers({ gatherer, callerContent, deadline: wait, logger: {} });
    const played = await new QueryPlay({ answers, contentCatalog: catalog, deadline: wait, logger: {} }).play('q', moment);
    expect(played.items).toHaveLength(10);
    // A list of titles to look at is not waited for longer than on a shelf.
    expect(played.failed).toEqual([{ type: 'films', id: null, source: 'films', reason: 'timeout' }]);
  });
});

it('what is missing is logged by source and reason, with no title and not the name of a person\'s own', async () => {
  const said = async (id) => {
    const warn = vi.fn();
    const { play } = playing({ ...result([all('plex:broken'), all('plex:down'), t('plex:1')]), query: { id, title: 'A title' } }, { logger: { warn } });
    await play.play(id, moment);
    return warn.mock.calls;
  };
  expect(await said('news')).toEqual([['content.query.play_incomplete', { query: 'news', items: 1, pending: false, failed: { 'plex:unreachable': 1, 'plex:empty': 1 } }]]);
  expect((await said('~mine-1'))[0][1].query).toBe('own');
});

describe('the picture of a query', () => {
  const picture = async (first, how) => {
    const answers = { first: vi.fn(async () => first) };
    return new QueryPlay({ answers, contentCatalog, deadline, logger: {} }).picture('q', moment, how);
  };

  it('is its cover, or that of the first thing that plays', async () => {
    expect(await picture({ cover: 'photos:9', first: null })).toEqual({ cover: 'photos:9' });
    expect(await picture({ first: t('photos:1', { play: { id: 'photos:1', thumbnail: '/1.jpg' }, art: { url: '/other.jpg' } }) })).toEqual({ url: '/1.jpg' });
    expect(await picture({ first: t('plex:3', { art: { url: '/3.jpg' } }) })).toEqual({ url: '/3.jpg' });
  });

  it('is none for a card or an empty query', async () => {
    expect(await picture({ first: cardNode({ id: 'c', role: 'opening', content: {}, play: { thumbnail: '/c.jpg' } }) })).toBeNull();
    expect(await picture({ first: null })).toBeNull();
  });
});

it('a line that names one title of a source gives that title, which stands for all it holds', async () => {
  const resolvePlayables = vi.fn();
  const findItem = vi.fn(async (_resolution, id) => (id === 'plex:3' ? { presence: 'found', item: { id, title: 'A series', metadata: { type: 'show' } } } : { presence: 'missing' }));
  const { named } = createTitleSources({ contentCatalog: { ...contentCatalog, findItem, resolvePlayables }, factsOf: () => ({}) });
  const read = async (_source, work) => ({ value: await work() });
  const find = (contentId) => named.find({ kind: 'plex', line: { contentId } }, moment, { read });
  const { nodes, until } = await find('plex:3');
  expect(nodes).toMatchObject([{ id: 'plex:3', title: 'A series', type: 'show', whole: true }]);
  expect(nodes[0].play).toBeUndefined();
  expect(until).toBeUndefined();
  expect(resolvePlayables).not.toHaveBeenCalled();
  expect(await find('plex:9')).toMatchObject({ nodes: [], missing: ['plex:9'] });
  expect(await find('films:1')).toMatchObject({ nodes: [] });
});
