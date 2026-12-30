/**
 * Every list answer says the shape of each row's picture (`art: {url, shape}`),
 * from what the item is (content-catalog's mediaArt.mjs).
 */
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createMediaRouter } from './media.mjs';
import { createMediaHouseRouter } from './mediaHouse.mjs';
import { HouseholdMediaMemoryService } from '../application/HouseholdMediaMemoryService.mjs';
import { MediaSuggestionsService } from '../application/MediaSuggestionsService.mjs';
import { MediaPicksService } from '../application/MediaPicksService.mjs';
import { ScreenPlaybackService } from '../application/ScreenPlaybackService.mjs';
import { OccasionsService } from '../application/OccasionsService.mjs';
import { withArt } from '../../../../../__capabilities/content-catalog/server/media-terms.mjs';
import { createContentRouter } from '../../../../../__capabilities/content-catalog/server/api/content.mjs';

const OUTSIDE = 'https://pictures.example/program.png?key=1';
const ITEMS = {
  'program:sample': { id: 'program:sample', title: 'Sample Program', type: 'program', thumbnail: OUTSIDE, metadata: { type: 'program' } },
  'query:sample': { id: 'query:sample', title: 'Sample Query', thumbnail: '/pic/query', metadata: { type: 'query' } },
  'plex:episode': { id: 'plex:episode', title: 'Sample Episode', thumbnail: '/pic/gone', metadata: { type: 'episode', artShape: 'landscape' } },
  'share:video': { id: 'share:video', title: 'Shared Video', thumbnail: '/pic/video', mediaType: 'video', metadata: {} },
  'plex:film': { id: 'plex:film', title: 'Sample Film', thumbnail: '/pic/film', metadata: { type: 'movie' } },
  'plex:bare': { id: 'plex:bare', title: 'No Picture', thumbnail: null, metadata: { type: 'movie' } },
};
const SHAPES = { 'program:sample': 'square', 'program:favourite': 'square', 'query:sample': 'square', 'plex:episode': 'landscape', 'share:video': 'landscape', 'plex:film': 'tall', 'plex:frame': 'landscape', 'plex:bare': 'tall' };
const AT = '2026-10-01 21:00:00';
const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };

function makeApp() {
  const favourites = [{ id: 'program:favourite', kind: 'collection', type: 'program', title: 'Favourite', thumbnail: OUTSIDE }];
  const playLedger = { plays: async () => Object.keys(ITEMS).map((contentId, i) => ({
    contentId, deviceId: 'fleet:sample-tv', startedAt: `2026-10-01T2${i}:00:00.000Z`, localTime: `2026-10-01 2${i}:00:00`,
  })) };
  const memory = new HouseholdMediaMemoryService({
    progressMemory: { listAllProgress: async () => Object.keys(ITEMS).map((contentId) => ({
      namespaceId: 'x', progress: { contentId, playhead: 1000, duration: 2000, lastPlayed: AT, lastDevice: 'fleet:sample-tv',
        spots: { 'fleet:sample-tv': { playhead: 1000, duration: 2000, lastPlayed: AT } } },
    })) },
    listsStore: { loadFavourites: async () => favourites, saveFavourites: async () => {}, loadRemoved: async () => ({}), saveRemoved: async () => {} },
    contentCatalog: { resolveSource: (source, id) => ({ source, localId: id }), getItem: async (_r, id) => ITEMS[id] ?? null, getList: async () => [] },
    markContentWatched: null, nowTimestamp: () => '2026-10-02 08:00:00', clock: { now: () => Date.parse('2026-10-02T08:00:00Z') },
    withArt, logger,
  });
  const picksMemory = { listFavourites: async () => ({ items: favourites }), listRemoved: async () => ({ items: [] }) };
  const queue = { position: 0, shuffle: false, repeat: 'off', volume: 1, shuffleOrder: [], items: Object.values(ITEMS).map(({ id, title, thumbnail, mediaType, metadata }) => ({ queueId: id, contentId: id, title, thumbnail, mediaType, type: metadata.type })) };
  const historyMemory = new HouseholdMediaMemoryService({
    progressMemory: { listAllProgress: async () => [] },
    listsStore: { loadRemoved: async () => ({}) }, playLedger, logger,
    contentCatalog: { resolveSource: (source, id) => ({ source, localId: id }), getItem: async (_r, id) => ITEMS[id] ?? null },
    nowTimestamp: () => '2026-10-02 08:00:00', clock: { now: () => Date.parse('2026-10-02T08:00:00Z') },
  });
  const app = express().use(express.json());
  app.use('/api/v1/media', createMediaHouseRouter({
    screenPlayback: new ScreenPlaybackService({ playLedger, memory: historyMemory, logger, clock: { now: () => Date.parse('2026-10-02T08:00:00Z') } }),
    suggestions: new MediaSuggestionsService({ memory, logger }),
    picks: new MediaPicksService({ memory: picksMemory, nowLocal: () => '2026-10-02 08:00:00', logger,
      library: { unwatched: async () => [
        ...[ITEMS['plex:film']].map(({ id, title, thumbnail }) => ({ id, title, thumbnail, type: 'movie' })),
        // The library says this film's picture is a frame of it.
        { id: 'plex:frame', title: 'Frame Film', thumbnail: '/pic/frame', type: 'movie', art: { url: '/pic/frame', shape: 'landscape' } },
      ] } }),
    logger,
  }));
  app.use('/api/v1/media', createMediaRouter({
    mediaQueueService: { load: async () => queue, addItems: async (items) => items, removeItem: async () => queue }, mediaSurfaceConfig: {}, mediaQueueEvents: { changed: vi.fn() }, createMediaQueue: (p) => p,
    householdMediaMemory: { carryOn: (q) => memory.carryOn(q), recent: (q) => memory.recent(q), history: (q) => historyMemory.history(q), listFavourites: (...args) => memory.listFavourites(...args) },
    occasions: new OccasionsService({
      lists: { lists: async () => [] }, nowLocal: () => '2026-10-02 08:00:00', logger,
      store: { load: async () => ({ builtAt: AT, occasions: [{ id: 'program:sample', name: 'Sample', target: 'program:sample', mode: 'pick', verdict: 'living', usualWeekdays: [], usualHour: 8, evidence: { days: 5 } }] }) },
    }),
    withArt, logger,
  }));
  const results = Object.values(ITEMS);
  app.use('/api/v1/content', createContentRouter({
    withArt, logger,
    contentQueryService: {
      search: async () => ({ items: results, total: results.length }),
      list: async () => ({ items: results, total: results.length }),
      searchStream: async function* stream() { yield { event: 'pending', pending: [] }; yield { event: 'results', items: results }; },
    },
  }));
  return app;
}

const streamed = (res) => res.text.split('\n\n').filter(Boolean).map((line) => JSON.parse(line.replace(/^data: /, ''))).flatMap((event) => event.items ?? []);
const ROUTES = {
  'media/suggestions': (res) => res.body.rows.flatMap((row) => row.items),
  'media/household/carry-on': (res) => res.body.items,
  'media/household/recent': (res) => res.body.items,
  'media/household/favourites': (res) => res.body.items,
  'media/household/history': (res) => res.body.sittings.flatMap((sitting) => sitting.items),
  'media/screens/fleet:sample-tv/played-earlier': (res) => res.body.items,
  'media/screens/fleet:sample-tv/played-here': (res) => res.body.items,
  'media/queue': (res) => res.body.items,
  'media/picks': (res) => res.body.items,
  'content/query/search?text=sample': (res) => res.body.items,
  'content/query/list?from=playlists': (res) => res.body.items,
  'content/query/search/stream?text=sample': streamed,
};

const expectArt = (items) => {
  expect(items.length).toBeGreaterThan(0);
  for (const item of items) {
    const id = item.contentId ?? item.id;
    expect(item.art, id).toEqual({ url: item.thumbnail ?? null, shape: SHAPES[id] });
  }
};

describe('art on every list answer', () => {
  it.each(Object.entries(ROUTES))('GET /%s: every item has art, with its shape', async (path, itemsOf) => {
    expectArt(itemsOf(await request(makeApp()).get(`/api/v1/${path}`).expect(200)));
  });

  it('what is added to the queue, and the queue after a removal, have it too', async () => {
    const items = [{ contentId: 'share:video', thumbnail: '/pic/video', mediaType: 'video' }];
    const added = await request(makeApp()).post('/api/v1/media/queue/items').send({ items }).expect(200);
    expectArt(added.body.added);
    expectArt(added.body.queue.items);
    expectArt((await request(makeApp()).delete('/api/v1/media/queue/items/plex:episode').expect(200)).body.items);
  });

  it('GET /media/occasions: an occasion has no picture, and says so', async () => {
    const res = await request(makeApp()).get('/api/v1/media/occasions').expect(200);
    expect(res.body.occasions).toEqual([expect.objectContaining({ id: 'program:sample', art: { url: null, shape: 'square' } })]);
  });
});
