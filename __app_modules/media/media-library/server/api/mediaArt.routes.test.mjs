/**
 * Every list answer says the shape of each row's picture (`art: {url, shape}`),
 * measured from the picture for a programme or a saved query, never guessed.
 */
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createMediaRouter } from './media.mjs';
import { createMediaHouseRouter } from './mediaHouse.mjs';
import { HouseholdMediaMemoryService } from '../application/HouseholdMediaMemoryService.mjs';
import { MediaSuggestionsService } from '../application/MediaSuggestionsService.mjs';
import { MediaPicksService } from '../application/MediaPicksService.mjs';
import { OccasionsService } from '../application/OccasionsService.mjs';
import { ArtShapes } from '../../../../../__capabilities/content-catalog/server/media-describer.mjs';
import { createContentRouter } from '../../../../../__capabilities/content-catalog/server/api/content.mjs';

const OUTSIDE = 'https://pictures.example/program.png?key=1';
const SIZES = { [OUTSIDE]: { width: 800, height: 800 }, '/pic/query': { width: 400, height: 600 }, '/pic/film': { width: 400, height: 600 } };
const ITEMS = {
  'program:sample': { id: 'program:sample', title: 'Sample Program', type: 'program', thumbnail: OUTSIDE, metadata: { type: 'program' } },
  'query:sample': { id: 'query:sample', title: 'Sample Query', thumbnail: '/pic/query', metadata: { type: 'query' } },
  'plex:episode': { id: 'plex:episode', title: 'Sample Episode', thumbnail: '/pic/gone', metadata: { type: 'episode', artShape: 'landscape' } },
  'query:gone': { id: 'query:gone', title: 'No Such Picture', thumbnail: '/pic/missing', metadata: { type: 'query' } },
  'plex:bare': { id: 'plex:bare', title: 'No Picture', thumbnail: null, metadata: { type: 'movie' } },
};
const SHAPES = { 'program:sample': 'square', 'query:sample': 'tall', 'plex:episode': 'landscape', 'query:gone': null, 'plex:bare': null };
const AT = '2026-10-01 21:00:00';
const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Slower than an answer, as a real picture is.
const slowly = async (url) => { await pause(60); return SIZES[url] ?? null; };

function makeApp({ measure = slowly } = {}) {
  const artShapes = new ArtShapes({ measure: vi.fn(measure), logger });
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
    artShapes, logger,
  });
  const picksMemory = { listFavourites: async () => ({ items: favourites }), listRemoved: async () => ({ items: [] }) };
  const queue = { position: 0, shuffle: false, repeat: 'off', volume: 1, shuffleOrder: [], items: Object.values(ITEMS).map(({ id, title, thumbnail }) => ({ queueId: id, contentId: id, title, thumbnail })) };
  const historyMemory = new HouseholdMediaMemoryService({
    progressMemory: { listAllProgress: async () => [] },
    listsStore: { loadRemoved: async () => ({}) }, playLedger, artShapes, logger,
    contentCatalog: { resolveSource: (source, id) => ({ source, localId: id }), getItem: async (_r, id) => ITEMS[id] ?? null },
    nowTimestamp: () => '2026-10-02 08:00:00', clock: { now: () => Date.parse('2026-10-02T08:00:00Z') },
  });
  const app = express();
  app.use('/api/v1/media', createMediaHouseRouter({
    suggestions: new MediaSuggestionsService({ memory, artShapes, logger }),
    picks: new MediaPicksService({ memory: picksMemory, nowLocal: () => '2026-10-02 08:00:00', artShapes, logger,
      library: { unwatched: async () => [ITEMS['query:sample']].map(({ id, title, thumbnail }) => ({ id, title, thumbnail, type: 'movie' })) } }),
    logger,
  }));
  app.use('/api/v1/media', createMediaRouter({
    mediaQueueService: { load: async () => queue }, mediaSurfaceConfig: {}, mediaQueueEvents: { changed: vi.fn() }, createMediaQueue: (p) => p,
    householdMediaMemory: { carryOn: (q) => memory.carryOn(q), recent: (q) => memory.recent(q), history: (q) => historyMemory.history(q), listFavourites: (...args) => memory.listFavourites(...args) },
    occasions: new OccasionsService({
      lists: { lists: async () => [] }, nowLocal: () => '2026-10-02 08:00:00', logger,
      store: { load: async () => ({ builtAt: AT, occasions: [{ id: 'program:sample', name: 'Sample', target: 'program:sample', mode: 'pick', verdict: 'living', usualWeekdays: [], usualHour: 8, evidence: { days: 5 } }] }) },
    }),
    artShapes, logger,
  }));
  const results = Object.values(ITEMS);
  app.use('/api/v1/content', createContentRouter({
    artShapes, logger,
    contentQueryService: {
      search: async () => ({ items: results, total: results.length }),
      searchStream: async function* stream() { yield { event: 'pending', pending: [] }; yield { event: 'results', items: results }; },
    },
  }));
  return { app, artShapes };
}

const streamed = (res) => res.text.split('\n\n').filter(Boolean).map((line) => JSON.parse(line.replace(/^data: /, ''))).flatMap((event) => event.items ?? []);
const ROUTES = {
  'media/suggestions': (res) => res.body.rows.flatMap((row) => row.items),
  'media/household/carry-on': (res) => res.body.items,
  'media/household/recent': (res) => res.body.items,
  'media/household/favourites': (res) => res.body.items,
  'media/household/history': (res) => res.body.sittings.flatMap((sitting) => sitting.items),
  'media/queue': (res) => res.body.items,
  'media/picks': (res) => res.body.items,
  'content/query/search?text=sample': (res) => res.body.items,
  'content/query/search/stream?text=sample': streamed,
};

describe('art on every list answer', () => {
  it.each(Object.entries(ROUTES))('GET /%s: every item has art, with the measured shape', async (path, itemsOf) => {
    const { app } = makeApp();
    const first = itemsOf(await request(app).get(`/api/v1/${path}`).expect(200));
    expect(first.length).toBeGreaterThan(0);
    for (const item of first) expect(item.art, item.id ?? item.contentId).toHaveProperty('shape');
    const before = Object.fromEntries(first.map((item) => [item.contentId ?? item.id, item.art.shape]));
    // Not measured yet: not known, rather than a guess by type.
    for (const id of ['program:sample', 'query:sample']) if (id in before) expect(before[id], id).toBeNull();
    await pause(250);
    const items = itemsOf(await request(app).get(`/api/v1/${path}`).expect(200));
    const known = { ...SHAPES, 'program:favourite': 'square' };
    // A queue row carries no facts of its own, so a picture that cannot be read has no shape there.
    if (path === 'media/queue') known['plex:episode'] = null;
    for (const item of items) {
      const id = item.contentId ?? item.id;
      expect(item.art, id).toEqual({ url: item.thumbnail ?? null, shape: known[id] });
    }
  });

  it('GET /media/occasions: an occasion has no picture, and says so', async () => {
    const res = await request(makeApp().app).get('/api/v1/media/occasions').expect(200);
    expect(res.body.occasions).toEqual([expect.objectContaining({ id: 'program:sample', art: { url: null, shape: null } })]);
  });

  it('measuring that never ends, or fails, holds no answer up', async () => {
    for (const measure of [() => new Promise(() => {}), async () => { throw new Error('refused'); }]) {
      const res = await request(makeApp({ measure }).app).get('/api/v1/media/suggestions').expect(200);
      expect(res.body.rows[0].items.find((item) => item.id === 'program:sample').art).toEqual({ url: OUTSIDE, shape: null });
    }
  });
});
