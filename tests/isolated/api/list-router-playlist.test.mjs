import { describe, test, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createListRouter } from "../../../__capabilities/content-catalog/server/api/list.mjs";
import { ListBrowseService } from "../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs";
import { RegistryContentCatalogGateway } from "../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs";
import { ContentAccessService } from "../../../__capabilities/content-catalog/server/application/ContentAccessService.mjs";
import { QueueService } from "../../../__capabilities/playback/server/application/services/QueueService.mjs";

/**
 * Test that the list router wraps playlists as single container items.
 * When /api/v1/list/plex/{playlistId} is called and the ID is a playlist,
 * the response should contain a single "show" container item (not the playlist's tracks).
 */
describe('list router playlist-as-show', () => {
  let app;
  let mockAdapter;
  let mockContentIdResolver;

  beforeEach(() => {
    // Mock adapter with playlist behavior
    mockAdapter = {
      getList: vi.fn(),
      getItem: vi.fn(),
      getContainerInfo: vi.fn()
    };

    mockContentIdResolver = {
      resolve: vi.fn().mockReturnValue({
        adapter: mockAdapter,
        localId: '450234',
        source: 'plex'
      })
    };

    const registry = { get: () => mockAdapter };
    const router = createListRouter({
      listBrowse: new ListBrowseService({ contentCatalog: new RegistryContentCatalogGateway({ registry }), contentIdResolver: mockContentIdResolver }),
      logger: { info: vi.fn(), warn: vi.fn() }
    });

    app = express();
    app.use('/api/v1/list', router);
  });

  test('wraps playlist as single show container item', async () => {
    // getList returns playlist tracks (normal adapter behavior)
    mockAdapter.getList.mockResolvedValue([
      { id: 'plex:1001', title: 'Track 1', mediaUrl: '/stream/1001', itemType: 'leaf', metadata: { type: 'episode' } },
      { id: 'plex:1002', title: 'Track 2', mediaUrl: '/stream/1002', itemType: 'leaf', metadata: { type: 'episode' } }
    ]);

    // getItem returns playlist metadata
    mockAdapter.getItem.mockResolvedValue({
      id: 'plex:450234',
      title: 'Stretch Playlist',
      thumbnail: '/proxy/plex/composite/450234'
    });

    // getContainerInfo identifies it as a playlist
    mockAdapter.getContainerInfo.mockResolvedValue({
      key: '450234',
      title: 'Stretch Playlist',
      image: '/proxy/plex/composite/450234',
      type: 'playlist',
      playlistType: 'video',
      childCount: 45
    });

    const res = await request(app).get('/api/v1/list/plex/450234');

    expect(res.status).toBe(200);
    // Should return exactly 1 item (the playlist as a container), not 2 tracks
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].type).toBe('show');
    expect(res.body.items[0].itemType).toBe('container');
    expect(res.body.items[0].title).toBe('Stretch Playlist');
    expect(res.body.items[0].id).toBe('plex:450234');
  });

  describe('J17-A the default card and the expanded answer', () => {
    const track = (n) => ({ id: `plex:${n}`, localId: String(n), title: `Track ${n}`, itemType: 'leaf',
      mediaType: 'video', resumable: true, mediaUrl: `/stream/${n}`, metadata: { type: 'episode', librarySectionID: 14 } });

    beforeEach(() => {
      // The playlist's own order, which is neither by id nor by title.
      mockAdapter.getList.mockResolvedValue([track(1003), track(1001), track(1002)]);
      mockAdapter.getItem.mockResolvedValue({ id: 'plex:450234', title: 'Sample Playlist', thumbnail: '/p.jpg' });
      mockAdapter.getContainerInfo.mockResolvedValue({ key: '450234', title: 'Sample Playlist', image: '/p.jpg', type: 'playlist', childCount: 3 });
    });

    test('the card is the playlist itself, marked as one', async () => {
      const { body } = await request(app).get('/api/v1/list/plex/450234').expect(200);
      expect(body.total).toBe(1);
      expect(body.info.type).toBe('playlist');
      expect(body.items).toEqual([expect.objectContaining({
        id: 'plex:450234', title: 'Sample Playlist', label: 'Sample Playlist',
        itemType: 'container', type: 'show', sourceType: 'playlist', childCount: 3,
        thumbnail: '/p.jpg', image: '/p.jpg',
        list: { contentId: 'plex:450234', plex: 450234 }, queue: { contentId: 'plex:450234', plex: 450234 },
      })]);
      // No rating: it sorts by being a playlist. Nothing to play directly, and no word on who may open it.
      expect(body.items[0].rating ?? null).toBeNull();
      for (const field of ['play', 'open', 'access', 'allowed']) expect(body.items[0]).not.toHaveProperty(field);
    });

    test('expand answers the tracks in the order of the playlist', async () => {
      const { body } = await request(app).get('/api/v1/list/plex/450234/expand').expect(200);
      expect(body.items.map(item => item.id)).toEqual(['plex:1003', 'plex:1001', 'plex:1002']);
      expect(body.total).toBe(3);
      expect(body.items.some(item => 'sourceType' in item)).toBe(false);
      expect(body.info.type).toBe('playlist');
    });

    test('a page of the expanded list keeps that order; a page of the card is the card', async () => {
      const page = await request(app).get('/api/v1/list/plex/450234/expand?take=2&skip=1').expect(200);
      expect(page.body.items.map(item => item.id)).toEqual(['plex:1001', 'plex:1002']);
      expect(page.body.total).toBe(3);
      const card = await request(app).get('/api/v1/list/plex/450234?take=2').expect(200);
      expect(card.body.items.map(item => item.id)).toEqual(['plex:450234']);
    });

    test('a queue made from the card id has the same order, with the playlist as its container', async () => {
      const resolution = { source: 'plex', localId: '450234' };
      let seen = [];
      const contentCatalog = {
        getItem: async () => ({ id: 'plex:450234', title: 'Sample Playlist', metadata: { type: 'playlist' } }),
        resolvePlayables: async () => mockAdapter.getList(),
      };
      const service = new ContentAccessService({
        contentIdResolver: { resolve: () => resolution }, contentCatalog, queueService: new QueueService({ mediaProgressMemory: { listSourceProgress: async () => seen } }),
      });
      const queue = await service.queue({ compoundId: 'plex:450234', shuffle: false });
      expect(queue.items.map(item => item.id)).toEqual(['plex:1003', 'plex:1001', 'plex:1002']);
      expect(queue).toMatchObject({ finalId: 'plex:450234', container: { title: 'Sample Playlist' } });
      // What was watched goes behind the rest; the list route never moves it.
      seen = [{ contentId: 'plex:1003', playhead: 100, duration: 100, percent: 100, completedAt: '2026-01-01T00:00:00Z', lastPlayed: '2026-01-01T00:00:00Z' }];
      const again = await service.queue({ compoundId: 'plex:450234', shuffle: false });
      expect(again.items.map(item => item.id)).toEqual(['plex:1001', 'plex:1002', 'plex:1003']);
    });
  });

  test('does NOT wrap collections as containers', async () => {
    mockContentIdResolver.resolve.mockReturnValue({
      adapter: mockAdapter,
      localId: '364851',
      source: 'plex'
    });

    mockAdapter.getList.mockResolvedValue([
      { id: 'plex:662027', title: '630', itemType: 'container', metadata: { type: 'show' } },
      { id: 'plex:662028', title: 'HIIT', itemType: 'container', metadata: { type: 'show' } }
    ]);

    mockAdapter.getItem.mockResolvedValue({
      id: 'plex:364851',
      title: 'Stretch Collection',
      thumbnail: '/proxy/plex/thumb/364851'
    });

    mockAdapter.getContainerInfo.mockResolvedValue({
      key: '364851',
      title: 'Stretch Collection',
      type: 'collection',
      childCount: 12
    });

    const res = await request(app).get('/api/v1/list/plex/364851');

    expect(res.status).toBe(200);
    // Should return the 2 shows, NOT a single container
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].type).toBe('show');
  });
});
