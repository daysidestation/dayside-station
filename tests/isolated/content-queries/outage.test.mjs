/**
 * What a play answers while a source is down: not that nothing plays, which has the player go on to
 * the next title, but that it could not be read, which may be asked again. Everything here but the
 * media server's answers and the watch records is the code in use.
 */
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ContentSourceRegistry } from '../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from '../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { ListAdapter } from '../../../__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs';
import { PlexAdapter } from '../../../__capabilities/content-catalog/server/adapters/providers/plex/PlexAdapter.mjs';
import { ContentIdResolver } from '../../../__capabilities/content-catalog/server/application/ContentIdResolver.mjs';
import { ContentQueryService } from '../../../__capabilities/content-catalog/server/application/ContentQueryService.mjs';
import { unopened } from '../../../__capabilities/content-catalog/server/domain/queries/unopened.mjs';
import { createPlayRouter } from '../../../__capabilities/playback/server/api/play.mjs';
import { createPlaybackReadOperations } from '../../../__capabilities/playback/server/composition/content-api.mjs';

const episode = (key, season) => ({ ratingKey: key, type: 'episode', title: `Part ${key}`, duration: 60000, parentRatingKey: season, grandparentRatingKey: '10', Media: [{ Part: [{ key: `/parts/${key}` }] }] });
const TREE = {
  10: { ratingKey: '10', type: 'show', title: 'A show', children: ['11', '12'] },
  11: { ratingKey: '11', type: 'season', title: 'One', parentRatingKey: '10', children: ['111'] },
  12: { ratingKey: '12', type: 'season', title: 'Two', parentRatingKey: '10', children: ['121'] },
  111: episode('111', '11'), 121: episode('121', '12'),
  20: { ratingKey: '20', type: 'movie', title: 'A film', duration: 60000, Media: [{ Part: [{ key: '/parts/20' }] }] },
};
const DOWN = () => Object.assign(new Error('connect refused by 10.9.8.7'), { code: 'ECONNREFUSED' });

/** `down`: which paths the media server does not answer now. */
function station(titles) {
  let down = () => false;
  const get = vi.fn(async (url) => {
    const { pathname } = new URL(url);
    if (down(pathname)) throw DOWN();
    const [, key, children] = /^\/library\/metadata\/(\d+)(\/children)?$/.exec(pathname) ?? [];
    if (key && !TREE[key]) throw Object.assign(new Error('gone'), { response: { status: 404 } });
    const rows = !key ? [] : children ? (TREE[key].children ?? []).map((id) => TREE[id]) : [TREE[key]];
    return { data: { MediaContainer: { size: rows.length, Metadata: rows.map(({ children: _children, ...row }) => row) } } };
  });
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const mediaProgressMemory = { listProgress: async () => [], listSourceProgress: async () => [], listAllProgress: async () => [], findProgress: async () => null };
  const registry = new ContentSourceRegistry();
  const plex = new PlexAdapter({ host: 'http://plex.test', token: 't', mediaProgressMemory, logger: {} }, { httpClient: { get, request: vi.fn() }, logger: {} });
  registry.register(plex, { category: 'media', provider: 'plex' });
  const query = { source: 'query', prefixes: [{ prefix: 'query' }], getItem: async (id) => ({ id, title: 'Q', itemType: 'container' }), getList: async () => [], resolvePlayables: async () => titles.map((id) => unopened({ id, title: 'A title', art: { url: null } })) };
  registry.register(query, { category: 'list', provider: 'query' });
  const contentCatalog = new RegistryContentCatalogGateway({ registry, logger: {} });
  const { playbackReadService } = createPlaybackReadOperations({
    contentCatalog, contentIdResolver: new ContentIdResolver(contentCatalog, {}), contentQueryService: new ContentQueryService({ contentCatalog, mediaProgressMemory, logger: {} }), mediaProgressMemory, logger,
    playResponseService: { getWatchState: async () => null, toPlayResponse: ({ id }) => ({ id }) },
  });
  const lists = new ListAdapter({ dataPath: '/no/such/folder', registry, mediaProgressMemory, logger: {} });
  const app = express();
  app.use('/play', createPlayRouter({ playbackReadService, recordPlaybackProgress: {}, logger }));
  const play = async (id) => { const { status, body } = await request(app).get(`/play/${id}`); return { status, body }; };
  return { contentCatalog, lists, logger, play, goDown: (which) => { down = which; } };
}
const ALL = () => true;
const REFUSED = { status: 503, body: { error: 'Source could not be reached', code: 'source_unreachable', source: 'plex' } };

describe('a play while the media server is down', () => {
  it.each([['a film', 'plex:20'], ['a show', 'plex:10'], ['a show, shuffled', 'plex:10/shuffle']])('%s: it could not be read', async (_name, id) => {
    const { play, goDown, logger } = station([]);
    goDown(ALL);
    expect(await play(id)).toEqual(REFUSED);
    expect(logger.warn).toHaveBeenCalledWith('play.source.unreachable', { source: 'plex', error: 'ECONNREFUSED' });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/10\.9\.8\.7/);
    goDown(() => false);
    expect((await play(id)).status).toBe(200);
  });

  it('a show of which the seasons cannot be read does not hold nothing', async () => {
    const { play, goDown } = station([]);
    goDown((path) => /\/1[12](\/|$)/.test(path));
    expect((await play('plex:10')).status).toBe(503);
    // One of them can: it plays that, as before.
    goDown((path) => /\/11(\/|$)/.test(path));
    expect(await play('plex:10')).toMatchObject({ status: 200, body: { id: 'plex:121' } });
  });

  it('one that is gone is gone, and one that holds nothing plays nothing', async () => {
    const { play } = station([]);
    expect(await play('plex:99')).toMatchObject({ status: 404, body: { error: 'Item not found' } });
    expect((await play('plex:99')).body.code).toBeUndefined();
  });
});

describe('a play of a shelf', () => {
  it.each(['query:q', 'query:q/shuffle'])('of which no title can be read could not be read (%s)', async (id) => {
    const { play, goDown } = station(['plex:10', 'plex:20']);
    goDown(ALL);
    expect(await play(id)).toEqual({ ...REFUSED, body: { ...REFUSED.body, source: 'query' } });
  });

  it('passes over a title that cannot be read, for one that can', async () => {
    const { play, goDown } = station(['plex:20', 'plex:10']);
    goDown((path) => /\/20$/.test(path));
    expect(await play('query:q')).toMatchObject({ status: 200, body: { id: 'plex:111' } });
  });

  it('of which all titles are gone plays nothing', async () => {
    expect(await station(['plex:98', 'plex:99']).play('query:q')).toMatchObject({ status: 404, body: { reason: 'plays-nothing' } });
  });
});

it('a slot that opens a title of a query tells the two apart too', async () => {
  const { lists, goDown } = station([]);
  expect((await lists.nextOf('plex:10')).id).toBe('plex:111');
  expect(await lists.nextOf('plex:99')).toBeNull();
  goDown(ALL);
  await expect(lists.nextOf('plex:10')).rejects.toThrow();
  // A slot that names the show itself is empty then, as it always was.
  expect(await lists._getNextPlayableFromChild({ id: 'plex:10', source: 'plex' }, { adapter: lists.registry.get('plex'), localId: '10' })).toBeNull();
});
