import { describe, it, expect, vi } from 'vitest';
import { QueryPlay } from './QueryPlay.mjs';
import { createTitleSources } from './titleSources.mjs';
import { cardNode, groupNode, titleNode } from '../../domain/queries/nodes.mjs';

const moment = { now: new Date('2026-12-30T20:00:00Z'), timeZone: 'America/Los_Angeles' };
const t = (id, more = {}) => titleNode({ id, art: { url: null, shape: 'wide' }, ...more });
const deadline = { run: (work) => work };
const EPISODES = { 'plex:3': ['plex:31', 'plex:32'], 'plex:1': ['plex:1'] };
const contentCatalog = {
  resolveSource: (source, localId) => (source === 'app' ? null : { source, localId }),
  resolvePlayables: async ({ source, localId }) => {
    if (source === 'books') return null;
    if (localId === 'broken') throw new Error('down');
    return EPISODES[`${source}:${localId}`].map((id) => ({ id }));
  },
};
const contentQueries = { resolve: vi.fn(async (_source, _id, _context, _overrides, { playables }) => ({ items: playables.slice(1) })) };
const play = new QueryPlay({ contentCatalog, contentQueries, deadline, logger: {} });
const result = (nodes, more = {}) => ({ nodes, ordered: false, ...more });

describe('what a player makes of an answer', () => {
  it('opens titles in their places, shows cards as slides, and lays groups flat', async () => {
    const photo = { id: 'photos:1' };
    const slide = { id: 'titlecard:q:0' };
    const opened = await play.items(result([
      cardNode({ id: slide.id, role: 'opening', content: {}, play: slide }), t('plex:3'), groupNode({ id: 'g', nodes: [t('photos:1', { play: photo }), t('plex:1')] }),
    ], { audio: { queue: ['plex:9'] }, ordered: true }), moment);
    expect(opened).toEqual({ items: [slide, { id: 'plex:31' }, { id: 'plex:32' }, photo, { id: 'plex:1' }], audio: { queue: ['plex:9'] }, ordered: true, failed: [], unplayable: [] });
    expect(opened.items[3]).toBe(photo);
  });

  it('next: one of each container, by the household\'s watch state', async () => {
    expect((await play.items(result([t('plex:3')]), moment, { open: 'next' })).items).toEqual([{ id: 'plex:32' }]);
    expect(contentQueries.resolve).toHaveBeenCalledWith('plex', '3', { now: moment.now }, { strategy: 'sequential', allowFallback: true }, { playables: [{ id: 'plex:31' }, { id: 'plex:32' }] });
  });

  it('names what could not be opened, and what plays nothing', async () => {
    const opened = await play.items(result([t('plex:broken'), t('app:clock'), t('books:1'), t('plex:1')]), moment);
    expect(opened).toMatchObject({ items: [{ id: 'plex:1' }], unplayable: ['app:clock', 'books:1'], failed: [{ type: 'open', id: 'plex:broken', source: 'plex', reason: 'unreachable' }] });
  });

  it('knows two ways to open', async () => {
    await expect(play.items(result([]), moment, { open: 'some' })).rejects.toThrow(/not all or next/);
    await expect(new QueryPlay({ contentCatalog, deadline }).items(result([]), moment, { open: 'next' })).rejects.toThrow(/contentQueries/);
  });
});

it('a line that names one title of a source gives its title unopened', async () => {
  const resolvePlayables = vi.fn();
  const findItem = vi.fn(async (_resolution, id) => (id === 'plex:3' ? { presence: 'found', item: { id, title: 'A series', metadata: { type: 'show' } } } : { presence: 'missing' }));
  const { named } = createTitleSources({ contentCatalog: { ...contentCatalog, findItem, resolvePlayables }, factsOf: () => ({}) });
  const read = async (_source, work) => ({ value: await work() });
  const find = (contentId) => named.find({ kind: 'plex', line: { contentId } }, moment, { read });
  const { nodes, until } = await find('plex:3');
  expect(nodes).toMatchObject([{ id: 'plex:3', title: 'A series', type: 'show' }]);
  expect(nodes[0].play).toBeUndefined();
  expect(until).toBeUndefined();
  expect(resolvePlayables).not.toHaveBeenCalled();
  expect(await find('plex:9')).toMatchObject({ nodes: [], missing: ['plex:9'] });
  expect(await find('films:1')).toMatchObject({ nodes: [] });
});
