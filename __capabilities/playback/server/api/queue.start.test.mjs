// `?start=<contentId>` on the queue endpoint: the queue begins at that item.
// In order it keeps its order and `startIndex` points at it (as a book's
// does); shuffled, it is placed first; a book is never reordered; an unknown
// start is ignored.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ContentAccessService } from '../../../content-catalog/server/application/ContentAccessService.mjs';
import { PlayableItem } from '../../../content-catalog/server/items.mjs';
import { MediaProgress } from '../../../content-catalog/server/domain/entities/MediaProgress.mjs';
import { QueueService } from '../application/services/QueueService.mjs';
import { QueuePresentationService } from '../application/QueuePresentationService.mjs';
import { createQueueRouter } from './queue.mjs';

const LIBRARY_KINDS = { Audiobooks: 'books' };
const track = (n, library = 'Music') => new PlayableItem({
  id: `plex:${n}`, localId: String(n), source: 'plex', title: `Track ${n}`,
  mediaType: 'audio', mediaUrl: `/api/v1/stream/plex:${n}`, duration: 200, resumable: library !== 'Music',
  metadata: { librarySectionTitle: library, librarySectionID: library === 'Music' ? 3 : 9 },
});

function makeApp(items, { progressRows = [] } = {}) {
  const queueService = new QueueService({
    mediaProgressMemory: { listSourceProgress: async () => progressRows, listProgress: async () => [] },
    // A fixed "random" that reverses, so a shuffle is visible.
    random: () => 0.999,
    libraryKinds: () => LIBRARY_KINDS,
  });
  const contentAccessService = new ContentAccessService({
    contentIdResolver: { resolve: (id) => ({ source: 'plex', localId: id.replace(/^plex:/, '') }) },
    contentCatalog: { getItem: async () => null, resolvePlayables: async () => [...items] },
    queueService,
  });
  const app = express();
  app.use('/api/v1/queue', createQueueRouter({
    contentExpression: { fromQuery: (query) => ({ options: { ...query } }) },
    contentAccessService,
    queuePresentationService: new QueuePresentationService(),
    logger: {},
  }));
  return request(app);
}

const ids = (body) => body.items.map((item) => item.contentId);
const album = [1, 2, 3, 4, 5].map((n) => track(n));

describe('GET /api/v1/queue ?start=', () => {
  it('in order: the order is kept and startIndex points at the start item', async () => {
    const { body } = await makeApp(album).get('/api/v1/queue/plex/461309?start=plex:3').expect(200);
    expect(ids(body)).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:4', 'plex:5']);
    expect(body.startIndex).toBe(2);
  });

  it('shuffled: the start item is first and the rest are shuffled after it', async () => {
    const { body } = await makeApp(album).get('/api/v1/queue/plex/461309?shuffle=1&start=plex:3').expect(200);
    expect(ids(body)[0]).toBe('plex:3');
    expect([...ids(body)].sort()).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:4', 'plex:5']);
    expect(body.startIndex).toBe(0);
  });

  it('an unknown start is ignored', async () => {
    const plain = await makeApp(album).get('/api/v1/queue/plex/461309').expect(200);
    const { body } = await makeApp(album).get('/api/v1/queue/plex/461309?start=plex:999').expect(200);
    expect(ids(body)).toEqual(ids(plain.body));
    expect(body.startIndex).toBe(plain.body.startIndex);
  });

  it('a book keeps its order; only its start moves', async () => {
    const book = [1, 2, 3, 4].map((n) => track(n, 'Audiobooks'));
    const { body } = await makeApp(book).get('/api/v1/queue/plex/727787?shuffle=1&start=plex:4').expect(200);
    expect(ids(body)).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:4']);
    expect(body.startIndex).toBe(3);
  });
});

// A show restarted at an episode (2026-12-09, Bluey): the queue is the show in
// its own order from that episode on, never the watched/unwatched order, and the
// start episode keeps its saved place.
describe('GET /api/v1/queue ?start= on a show', () => {
  const episode = (n) => new PlayableItem({
    id: `plex:${n}`, localId: String(n), source: 'plex', title: `Episode ${n}`,
    mediaType: 'dash_video', mediaUrl: `/api/v1/stream/plex:${n}`, duration: 420, resumable: true,
    metadata: { librarySectionTitle: 'TV Shows', librarySectionID: 2, parentId: n < 4 ? '59494' : '59526', grandparentId: '59493' },
  });
  const show = [1, 2, 3, 4, 5].map(episode);
  const progressRows = [
    new MediaProgress({ contentId: 'plex:1', playhead: 420, duration: 420, playCount: 1, lastPlayed: '2026-12-01 10:00:00' }),
    new MediaProgress({ contentId: 'plex:2', playhead: 200, duration: 420, playCount: 0, lastPlayed: '2026-12-09 10:00:00' }),
    new MediaProgress({ contentId: 'plex:4', playhead: 420, duration: 420, playCount: 1, lastPlayed: '2026-12-02 10:00:00' }),
  ];

  it('in order: the show order, startIndex at the episode, the later episodes after it', async () => {
    const { body } = await makeApp(show, { progressRows }).get('/api/v1/queue/plex/59493?start=plex:2').expect(200);
    expect(ids(body)).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:4', 'plex:5']);
    expect(body.startIndex).toBe(1);
  });

  it('the start episode resumes at its saved place', async () => {
    const { body } = await makeApp(show, { progressRows }).get('/api/v1/queue/plex/59493?start=plex:2').expect(200);
    expect(body.items[1].resumePosition).toBe(200);
  });

  it('a watched start episode still begins there, with what follows it in the show', async () => {
    const { body } = await makeApp(show, { progressRows }).get('/api/v1/queue/plex/59493?start=plex:4').expect(200);
    expect(ids(body).slice(body.startIndex)).toEqual(['plex:4', 'plex:5']);
  });

  it('shuffled: the episode first, the rest after it', async () => {
    const { body } = await makeApp(show, { progressRows }).get('/api/v1/queue/plex/59493?shuffle=1&start=plex:3').expect(200);
    expect(ids(body)[0]).toBe('plex:3');
    expect(body.startIndex).toBe(0);
    expect([...ids(body)].sort()).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:4', 'plex:5']);
  });

  it('without start the show keeps its watch-aware order', async () => {
    const { body } = await makeApp(show, { progressRows }).get('/api/v1/queue/plex/59493').expect(200);
    expect(ids(body)[0]).not.toBe('plex:1');
    expect(body.startIndex).toBeUndefined();
  });
});

describe('GET /api/v1/queue ?limit=1', () => {
  const book = [1, 2, 3, 4].map((n) => track(n, 'Audiobooks'));
  book[1].thumbnail = '/cover.jpg';

  it('answers the item it starts at, and what the whole queue holds', async () => {
    const { body } = await makeApp(book).get('/api/v1/queue/plex/727787?limit=1&start=plex:3').expect(200);
    expect(ids(body)).toEqual(['plex:3']);
    expect(body).toMatchObject({ count: 1, totalDuration: 200, whole: { count: 4, totalDuration: 800, thumbnail: '/cover.jpg' } });
  });

  it('says when chance picked what it starts at', async () => {
    const by = async (items) => (await makeApp(items).get('/api/v1/queue/plex/727787?limit=1').expect(200)).body.whole.startsByChance;
    expect(await by([Object.assign(track(1, 'Audiobooks'), { byChance: true }), track(2, 'Audiobooks')])).toBe(true);
    expect(await by([track(1, 'Audiobooks'), Object.assign(track(2, 'Audiobooks'), { byChance: true })])).toBeUndefined();
  });

  it('an empty queue is empty, and the whole answer carries no summary of itself', async () => {
    const none = await makeApp([]).get('/api/v1/queue/plex/1?limit=1').expect(200);
    expect(none.body).toMatchObject({ items: [], whole: { count: 0, totalDuration: 0, thumbnail: null } });
    const all = await makeApp(book).get('/api/v1/queue/plex/727787').expect(200);
    expect(all.body).not.toHaveProperty('whole');
  });
});
