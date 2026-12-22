// Media kinds (spec 2026-12-11) on the playback answers: the queue sends terms,
// relations (with the launch source) and art on every item and on its container;
// the play answer sends them on the item and echoes the container it was started from.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ContentAccessService } from '../../../content-catalog/server/application/ContentAccessService.mjs';
import { MediaDescriber } from '../../../content-catalog/server/media-describer.mjs';
import { PlayableItem, ListableItem } from '../../../content-catalog/server/items.mjs';
import { QueuePresentationService } from '../application/QueuePresentationService.mjs';
import { PlayResponseService } from '../application/services/PlayResponseService.mjs';
import { createQueueRouter } from './queue.mjs';

// Invented catalogue.
const track = (n, over = {}) => new PlayableItem({
  id: `plex:${100 + n}`, localId: String(100 + n), source: 'plex', title: `Piece ${n}`,
  mediaType: 'audio', mediaUrl: `/api/v1/stream/plex:${100 + n}`, duration: 200, resumable: false,
  thumbnail: `/t/${n}`,
  metadata: {
    type: 'track', librarySectionTitle: 'Music', defaultKind: 'music', artShape: 'square',
    itemIndex: n, itemCount: 12,
    relations: { tree: [{ role: 'parent', kind: 'album', id: 'plex:100', title: 'An Invented Album' }], credits: [{ role: 'maker', label: 'Artist', name: 'Ada Quill' }] },
    ...over,
  },
});
const PLAYLIST = new ListableItem({ id: 'plex:440001', source: 'plex', localId: '440001', title: 'Sunday Piano', itemType: 'container', metadata: { type: 'playlist' } });

function makeApp(items, { container = PLAYLIST, config = {} } = {}) {
  const contentAccessService = new ContentAccessService({
    contentIdResolver: { resolve: (id) => ({ source: 'plex', localId: id.replace(/^plex:/, '') }) },
    contentCatalog: { getItem: async () => container, resolvePlayables: async () => [...items] },
    queueService: { resolveQueue: async (list) => list },
  });
  const app = express();
  app.use('/api/v1/queue', createQueueRouter({
    contentExpression: { fromQuery: (query) => ({ options: { ...query } }) },
    contentAccessService,
    queuePresentationService: new QueuePresentationService(),
    mediaDescriber: new MediaDescriber({ readConfig: () => config }),
    logger: {},
  }));
  return request(app);
}

describe('GET /api/v1/queue with media terms', () => {
  it('each item carries terms, relations with the launch source, and art', async () => {
    const { body } = await makeApp([track(3), track(7)]).get('/api/v1/queue/plex/440001').expect(200);
    expect(body.items[0].terms).toMatchObject({ kind: 'music', ordinal: 'Track 3 of 12', unit: 'track', inOrder: false });
    expect(body.items[0].relations).toEqual({
      tree: [{ role: 'parent', kind: 'album', id: 'plex:100', title: 'An Invented Album' }],
      credits: [{ role: 'maker', label: 'Artist', name: 'Ada Quill' }],
      source: { kind: 'playlist', id: 'plex:440001', title: 'Sunday Piano', ordinal: 1, count: 2 },
    });
    expect(body.items[1].relations.source).toMatchObject({ ordinal: 2, count: 2 });
    expect(body.items[0].art).toEqual({ url: '/t/3', shape: 'square' });
  });
  it('the container carries terms too: its own kind, or the kind its items share', async () => {
    const { body } = await makeApp([track(3), track(7)]).get('/api/v1/queue/plex/440001').expect(200);
    expect(body.terms).toMatchObject({ kind: 'music', collection: 'playlist' });
  });
  it('a limited album queue still counts the whole album', async () => {
    const album = new ListableItem({ id: 'plex:100', source: 'plex', localId: '100', title: 'An Invented Album', itemType: 'container', metadata: { type: 'album', defaultKind: 'music' } });
    const items = [1, 2, 3].map((n) => track(n, { itemCount: null }));
    const { body } = await makeApp(items, { container: album }).get('/api/v1/queue/plex/100?limit=1').expect(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].terms.ordinal).toBe('Track 1 of 3');
  });
  it('a limited mixed playlist says the same kind as the whole one', async () => {
    const mixed = makeApp([track(1), track(2, { defaultKind: 'film' })]);
    const whole = await mixed.get('/api/v1/queue/plex/440001').expect(200);
    const limited = await mixed.get('/api/v1/queue/plex/440001?limit=1').expect(200);
    expect(whole.body.terms).toMatchObject({ kind: 'unknown', collection: 'playlist' });
    expect(limited.body.terms).toEqual(whole.body.terms);
  });
  it('library_kinds decides over the Plex default; old values still read (books → book)', async () => {
    const items = [track(1, { librarySectionTitle: 'Audiobooks' })];
    const { body } = await makeApp(items, { config: { library_kinds: { Audiobooks: 'books' } } }).get('/api/v1/queue/plex/440001').expect(200);
    expect(body.items[0].terms).toMatchObject({ kind: 'book', ordinal: 'Chapter 1 of 12', inOrder: true });
  });
  it('a queue of the item itself echoes no source', async () => {
    const { body } = await makeApp([track(1)], { container: null }).get('/api/v1/queue/plex:101').expect(200);
    expect(body.items[0].relations.source).toBeUndefined();
  });
});

describe('the play answer with media terms', () => {
  const service = (config = {}) => new PlayResponseService({
    mediaProgressMemory: null, mediaDescriber: new MediaDescriber({ readConfig: () => config }),
  });
  it('carries terms, relations and art, and the container it was started from', () => {
    const body = service().toPlayResponse(track(3), null, {
      launchedFrom: { kind: 'playlist', id: 'plex:440001', title: 'Sunday Piano', ordinal: 3, count: 40 },
    });
    expect(body.terms.ordinal).toBe('Track 3 of 12');
    expect(body.relations.source).toEqual({ kind: 'playlist', id: 'plex:440001', title: 'Sunday Piano', ordinal: 3, count: 40 });
    expect(body.art.shape).toBe('square');
  });
  it('a direct play has no source', () => {
    expect(service().toPlayResponse(track(3), null).relations.source).toBeUndefined();
  });
  it('without a describer the answer has no terms (as before)', () => {
    expect(new PlayResponseService({ mediaProgressMemory: null }).toPlayResponse(track(3), null).terms).toBeUndefined();
  });
});
