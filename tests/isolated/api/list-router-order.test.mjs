import { describe, test, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createListRouter } from "../../../__capabilities/content-catalog/server/api/list.mjs";
import { ListBrowseService } from "../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs";
import { RegistryContentCatalogGateway } from "../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs";

/**
 * A collection reads by year unless another order is asked (`?sort=`); the answer says
 * its order and the others, for the phone's picker. Ordering is the browse service's,
 * whatever the source: the adapter is only asked for its list.
 */
const films = [
  { id: 'plex:3', title: 'Toy Story 2', itemType: 'leaf', mediaUrl: '/s/3', metadata: { year: 1999, addedAt: '2020-01-03T00:00:00Z' } },
  { id: 'plex:1', title: 'The Incredibles', itemType: 'leaf', mediaUrl: '/s/1', metadata: { year: 2004, addedAt: '2020-01-01T00:00:00Z' } },
  { id: 'plex:2', title: 'A Bug\'s Life', itemType: 'leaf', mediaUrl: '/s/2', metadata: { year: 1998, addedAt: '2020-01-02T00:00:00Z' } },
];

function appFor(type) {
  const adapter = {
    getList: vi.fn().mockResolvedValue(films),
    getListPage: vi.fn(async () => ({ items: films, total: films.length })),
    getItem: vi.fn().mockResolvedValue({ id: 'plex:81075', title: 'Pixar' }),
    getContainerInfo: vi.fn().mockResolvedValue({ key: '81075', title: 'Pixar', type }),
  };
  const contentIdResolver = { resolve: vi.fn().mockReturnValue({ adapter, localId: '81075', source: 'plex' }) };
  const router = createListRouter({
    listBrowse: new ListBrowseService({ contentCatalog: new RegistryContentCatalogGateway({ registry: { get: () => adapter } }), contentIdResolver }),
    logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  });
  const app = express();
  app.use('/api/v1/list', router);
  return { app, adapter };
}

describe('list order', () => {
  test('a collection reads by year, read whole (never a source page), and says so', async () => {
    const { app, adapter } = appFor('collection');
    const res = await request(app).get('/api/v1/list/plex/81075?take=50');
    expect(res.body.items.map((i) => i.title)).toEqual(['A Bug\'s Life', 'Toy Story 2', 'The Incredibles']);
    expect(res.body.order).toBe('year');
    expect(res.body.orders.map((o) => o.key)).toEqual(['year', 'newest', 'title', 'added', 'rating']);
    expect(adapter.getListPage).not.toHaveBeenCalled();
  });

  test('another order asked is that order', async () => {
    const { app } = appFor('collection');
    const res = await request(app).get('/api/v1/list/plex/81075?sort=added');
    expect(res.body.items.map((i) => i.title)).toEqual(['Toy Story 2', 'A Bug\'s Life', 'The Incredibles']);
    expect(res.body.order).toBe('added');
  });

  test('a list that is not a collection keeps its own order unless one is asked', async () => {
    const { app } = appFor('show');
    const plain = await request(app).get('/api/v1/list/plex/81075');
    expect(plain.body.items.map((i) => i.title)).toEqual(films.map((f) => f.title));
    expect(plain.body.order).toBeUndefined();
    const asked = await request(app).get('/api/v1/list/plex/81075?sort=title');
    expect(asked.body.items.map((i) => i.title)).toEqual(['A Bug\'s Life', 'The Incredibles', 'Toy Story 2']);
  });
});
