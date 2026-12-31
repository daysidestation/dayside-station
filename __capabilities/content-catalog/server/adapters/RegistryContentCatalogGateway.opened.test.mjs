/** Whoever wants what plays, and cannot open a title of a query on its turn, asks for it opened. */
import { describe, expect, it, vi } from 'vitest';
import { RegistryContentCatalogGateway } from './RegistryContentCatalogGateway.mjs';
import { createOpenTitles } from '../composition/installation.mjs';
import { ContentQueryService } from '../application/ContentQueryService.mjs';
import { ItemService } from '../application/ItemService.mjs';
import { ListBrowseService } from '../application/services/ListBrowseService.mjs';
import { createPlaybackReadOperations } from '../../../playback/server/composition/content-api.mjs';
import { unopened } from '../domain/queries/unopened.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const series = (n) => unopened({ id: `films:${n}`, title: `Series ${n}`, type: 'show' });
const part = (id) => ({ id: `${id}-part`, title: 'Part', mediaUrl: `/stream/${id}`, metadata: { type: 'episode' } });
const still = { id: 'pictures:1', title: 'A picture', mediaUrl: '/picture/1' };

function setup({ next = async (id) => part(id), playables = Object.assign([series(1), still, series(2)], { audio: { volume: 8 } }) } = {}) {
  const shelf = {
    source: 'query',
    getItem: async (id) => ({ id, title: 'Shelf', itemType: 'container' }),
    getList: async () => [],
    resolvePlayables: vi.fn(async () => playables),
  };
  const registry = { get: (source) => (source === 'query' ? shelf : null), resolve: (id) => ({ adapter: shelf, source: 'query', localId: id.replace('query:', '') }), list: () => ['query'] };
  const catalog = new RegistryContentCatalogGateway({ registry, logger });
  const asked = vi.fn(next);
  catalog.opensTitlesWith(createOpenTitles({ next: asked, logger }));
  return { catalog, asked, playables, at: { source: 'query', localId: 'shelf' } };
}
const PLAYS = ['films:1-part', 'pictures:1', 'films:2-part'];
const ids = (items) => items.map(({ id }) => id);

describe('what plays, all opened', () => {
  it('opens each title in its place, and keeps what the list says of itself', async () => {
    const { catalog, at, asked } = setup();
    const found = await catalog.resolvePlayables(at, null, { opened: true });
    expect(ids(found)).toEqual(PLAYS);
    expect(found[0]).toMatchObject({ openedFrom: 'films:1', mediaUrl: '/stream/films:1' });
    expect(found.audio).toEqual({ volume: 8 });
    expect(asked).toHaveBeenCalledWith('films:1', expect.objectContaining({ opening: ['query:shelf'] }));
  });

  it('opens nothing for whoever does not ask, or when nothing waits', async () => {
    const { catalog, at, asked, playables } = setup();
    expect(await catalog.resolvePlayables(at)).toBe(playables);
    const plain = setup({ playables: [still] });
    expect(ids(await plain.catalog.resolvePlayables(at, null, { opened: true }))).toEqual(['pictures:1']);
    expect([asked, plain.asked].flatMap((fn) => fn.mock.calls)).toEqual([]);
  });

  it('says what could not be opened, and gives up a title there is no time for only when asked to', async () => {
    const next = async (id) => { if (id === 'films:1') throw new Error('down'); await new Promise((done) => { setTimeout(done, 60); }); return part(id); };
    const { catalog, at } = setup({ next });
    const some = await catalog.resolvePlayables(at, null, { opened: true, withinMs: 20 });
    expect([ids(some), some.incomplete]).toEqual([['pictures:1'], { late: 1, failed: 1 }]);
    const waited = await catalog.resolvePlayables(at, null, { opened: true });
    expect([ids(waited), waited.incomplete]).toEqual([['pictures:1', 'films:2-part'], { failed: 1 }]);
  });

  it('a title that cannot be opened here is no playable', async () => {
    const { at, playables } = setup();
    const shelf = { source: 'query', resolvePlayables: async () => playables };
    const bare = new RegistryContentCatalogGateway({ registry: { get: () => shelf }, logger });
    const found = await bare.resolvePlayables(at, null, { opened: true });
    expect([ids(found), found.incomplete]).toEqual([['pictures:1'], { failed: 2 }]);
  });
});

describe('who asks for it', () => {
  it('a list and an item of what is playable', async () => {
    const { catalog } = setup();
    const contentIdResolver = { resolve: (id) => ({ source: 'query', localId: id.replace('query:', '') }) };
    const list = await new ListBrowseService({ contentCatalog: catalog, contentIdResolver, logger })
      .browse({ source: 'query', localId: 'shelf', modifiers: { playable: true } });
    expect(ids(list.items)).toEqual(PLAYS);
    const { catalog: other } = setup();
    const answer = await new ItemService({ contentCatalog: other, menuMemory: { getAll: () => ({}), record() {} }, logger })
      .get({ source: 'query', localId: 'shelf', modifiers: { playable: true } });
    expect(ids(answer.items)).toEqual(PLAYS);
  });

  it('a count of what is not finished, which is left out when it would lack some', async () => {
    const count = (catalog) => new ContentQueryService({
      contentCatalog: catalog, logger,
      mediaProgressMemory: { listProgress: async () => [] },
    }).unwatchedCounts(['query:shelf']);
    const found = vi.fn(async (id) => part(id));
    expect(await count(setup({ next: found }).catalog)).toEqual({ 'query:shelf': { unwatched: 3, total: 3 } });
    expect(found).toHaveBeenCalledTimes(2);
    expect(await count(setup({ next: async () => { throw new Error('down'); } }).catalog)).toEqual({});
  });
});

it('the station opens them by the rule of a play', async () => {
  const at = { source: 'query', localId: 'shelf' };
  const shelf = { source: 'query', resolvePlayables: async () => [series(1)] };
  const films = { source: 'films', resolvePlayables: async (id) => [part(`films:${id}`)] };
  const registry = { get: (source) => ({ query: shelf, films })[source] ?? null };
  const catalog = new RegistryContentCatalogGateway({ registry, logger });
  const contentIdResolver = { resolve: (id) => ({ source: id.split(':')[0], localId: id.split(':')[1] }) };
  createPlaybackReadOperations({ contentCatalog: catalog, contentIdResolver, contentQueryService: null, playResponseService: {}, logger });
  expect(ids(await catalog.resolvePlayables(at, null, { opened: true }))).toEqual(['films:1-part']);
});
