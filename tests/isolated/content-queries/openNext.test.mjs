/**
 * Which part of a container is next. There are two rules in use: a program's or watchlist's slot
 * takes a new part before a begun one, a play a begun one before a new one. The titles that a
 * query leaves for their turn are opened by the rule of whoever plays them. Everything here but Plex's answers and the watch records is the
 * code in use.
 */
import { describe, expect, it, vi } from 'vitest';
import { ContentSourceRegistry } from '../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from '../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { ListAdapter } from '../../../__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs';
import { PlexAdapter } from '../../../__capabilities/content-catalog/server/adapters/providers/plex/PlexAdapter.mjs';
import { ContentIdResolver } from '../../../__capabilities/content-catalog/server/application/ContentIdResolver.mjs';
import { ContentQueryService } from '../../../__capabilities/content-catalog/server/application/ContentQueryService.mjs';
import { createOpenTitles } from '../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { unopened } from '../../../__capabilities/content-catalog/server/domain/queries/unopened.mjs';
import { createPlaybackReadOperations } from '../../../__capabilities/playback/server/composition/content-api.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const PART = 3000;
const part = (n, more) => ({
  id: `plex:10${n}`, localId: `10${n}`, source: 'plex', title: `Part ${n}`, itemType: 'item', mediaType: 'video', mediaUrl: `/stream/10${n}`, duration: PART,
  metadata: { type: 'episode' }, ...more,
});
const seen = (percent, more = {}) => ({ percent, playhead: (percent / 100) * PART, duration: PART, lastPlayed: '2026-12-01 20:00:00', ...more });

/** `records`: by part, what the household has seen of it. */
function household(records, more) {
  const parts = [1, 2, 3].map((n) => part(n, more));
  const states = Object.entries(records).map(([n, state]) => ({ contentId: `plex:10${n}`, ...state }));
  const mediaProgressMemory = { listProgress: async () => states, listSourceProgress: async () => states, listAllProgress: async () => [], findProgress: async (id) => states.find(({ contentId }) => contentId === id) ?? null };
  const registry = new ContentSourceRegistry();
  const plex = new PlexAdapter({ host: 'http://plex.test', token: 't', mediaProgressMemory, logger }, { httpClient: { get: vi.fn(), request: vi.fn() } });
  // A query with one title in it, and one that holds itself before it.
  const shelf = ['query:q', 'plex:10'].map((id) => unopened({ id, title: 'A title', art: { url: null } }));
  registry.register({ source: 'query', prefixes: [{ prefix: 'query' }], getItem: async (id) => ({ id, title: 'Q', itemType: 'container' }), getList: async () => [], resolvePlayables: async () => shelf }, { category: 'list', provider: 'query' });
  const season = { id: 'plex:10', title: 'A season', itemType: 'container', metadata: { type: 'season' } };
  plex.getItem = async (id) => { const key = String(id).replace('plex:', ''); return key === '10' ? season : parts.find(({ localId }) => localId === key) ?? null; };
  plex.getList = async () => parts;
  plex.getStoragePath = async () => 'plex/6';
  registry.register(plex, { category: 'media', provider: 'plex' });
  const contentCatalog = new RegistryContentCatalogGateway({ registry, logger });
  const contentQueryService = new ContentQueryService({ contentCatalog, mediaProgressMemory, logger });
  const { playbackReadService, openTitles } = createPlaybackReadOperations({
    contentCatalog, contentIdResolver: new ContentIdResolver(contentCatalog, {}), contentQueryService, mediaProgressMemory, logger,
    playResponseService: { getWatchState: async () => null, toPlayResponse: ({ id }, _state, { resume }) => ({ id, resume }) },
  });
  const lists = new ListAdapter({ dataPath: '/no/such/folder', registry, mediaProgressMemory, logger, openTitles: createOpenTitles({ next: (id, how) => lists.nextOf(id, how), logger }) });
  const byQuery = async () => (await openTitles.open(shelf, { opening: ['query:q'] })).items.map(({ id }) => id);
  return { playbackReadService, lists, registry, byQuery };
}

describe.each([
  ['nothing seen', {}, 1, 1],
  ['1 half seen', { 1: seen(50) }, 2, 1],
  ['1 done, 2 begun', { 1: seen(100), 2: seen(40) }, 3, 2],
  ['3 begun, 1 and 2 new', { 3: seen(40) }, 1, 3],
  ['1 skipped', { 1: seen(3, { skipped: true }) }, 2, 1],
  ['all begun', { 1: seen(10), 2: seen(20), 3: seen(60) }, 1, 3],
  ['all done', { 1: seen(100), 2: seen(100), 3: seen(100) }, 1, 1],
])('a season with %s', (_name, records, slot, play) => {
  it(`in a slot: ${slot}`, async () => {
    const { lists, registry, byQuery } = household(records);
    const inSlot = await lists._getNextPlayableFromChild({ id: 'plex:10', source: 'plex' }, registry.resolve('plex:10'));
    expect(inSlot.id).toBe(`plex:10${slot}`);
    // A slot that names the query.
    expect((await lists._getNextPlayableFromChild({ id: 'query:q', source: 'query' }, registry.resolve('query:q'))).id).toBe(`plex:10${slot}`);
  });

  it(`played: ${play}`, async () => {
    const { playbackReadService, byQuery } = household(records);
    expect((await playbackReadService.resolve({ compoundId: 'plex:10' })).body.id).toBe(`plex:10${play}`);
    expect(await byQuery()).toEqual([`plex:10${play}`]);
    expect((await playbackReadService.resolve({ compoundId: 'query:q' })).body.id).toBe(`plex:10${play}`);
  });
});

it('a book is played from the part heard last, not from the one furthest along', async () => {
  const heard = { 1: seen(80, { lastPlayed: '2026-12-01 20:00:00' }), 2: seen(20, { lastPlayed: '2026-12-02 20:00:00' }) };
  const { playbackReadService, byQuery } = household(heard, { mediaType: 'audio', metadata: { type: 'track', libraryKind: 'books' } });
  expect((await playbackReadService.resolve({ compoundId: 'plex:10' })).body.id).toBe('plex:102');
  expect(await byQuery()).toEqual(['plex:102']);
});

describe('a query of several titles', () => {
  const several = (registry, ids) => {
    registry.get('query').resolvePlayables = async () => ids.map((id) => unopened({ id, title: 'A title', art: { url: null } }));
  };
  // `gone:9` is not there; `query:q` is itself.
  const ORDER = ['gone:9', 'query:q', 'plex:10'];

  it('played with shuffle: any of them, and another where the drawn one plays nothing', async () => {
    const { playbackReadService, registry } = household({});
    several(registry, ORDER);
    for (let i = 0; i < 8; i += 1) expect((await playbackReadService.resolve({ compoundId: 'query:q', shuffle: true })).body.id).toBe('plex:101');
  });

  it('with nothing in it that plays, says that there is nothing, played or shuffled', async () => {
    const { playbackReadService, registry } = household({});
    several(registry, ['gone:9', 'query:q']);
    expect((await playbackReadService.resolve({ compoundId: 'query:q' })).kind).toBe('empty_container');
    expect((await playbackReadService.resolve({ compoundId: 'query:q', shuffle: true })).kind).toBe('no_playables');
  });

  it('in a slot with a strategy: the picked one opened, or another', async () => {
    const { lists, registry } = household({ 1: seen(50) });
    several(registry, ORDER);
    expect((await lists._pickViaStrategy('watchlist', registry.resolve('query:q'), { id: 'query:q', source: 'query' })).map(({ id }) => id)).toEqual(['plex:102']);
    several(registry, ['gone:9']);
    expect(await lists._pickViaStrategy('watchlist', registry.resolve('query:q'), { id: 'query:q', source: 'query' })).toEqual([]);
  });
});
