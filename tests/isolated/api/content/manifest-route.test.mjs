// manifest-route.test.mjs: the page manifest of a paged readable item, over HTTP.
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createContentRouter } from "../../../../__capabilities/content-catalog/server/api/content.mjs";
import { ContentSourceRegistry } from "../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs";
import { ContentDiscoveryService } from "../../../../__capabilities/content-catalog/server/application/services/ContentDiscoveryService.mjs";
import { RegistryContentCatalogGateway } from "../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs";
import { KomgaAdapter } from "../../../../__capabilities/content-catalog/server/adapters/providers/readable/komga/KomgaAdapter.mjs";
import { PlayResponseService } from "../../../../__capabilities/playback/server/application/services/PlayResponseService.mjs";
import { validatePageManifest } from '#shared/contracts/reading/pageManifest.mjs';

const book = {
  id: 'BOOK1', name: 'August 2010', seriesId: 'S1',
  media: { pagesCount: 3, mediaProfile: 'PDF' }, metadata: { title: 'August 2010' },
};
const pages = [1, 2, 3].map(number => ({ number, fileName: `p${number}.jpg`, mediaType: 'image/jpeg', width: 3200, height: 4810 }));

function station(answers) {
  const httpClient = {
    get: vi.fn(async (url) => {
      const answer = url.endsWith('/pages') ? answers.pages : answers.book;
      if (answer instanceof Error) throw answer;
      return { data: answer };
    }),
  };
  const registry = new ContentSourceRegistry();
  registry.register(new KomgaAdapter({ host: 'http://komga.test', apiKey: 'key' }, { httpClient }));
  // A source with no pages to list.
  registry.register({ source: 'plain', prefixes: [{ prefix: 'plain' }], getItem: async () => null, getList: async () => [] });
  const contentCatalog = new RegistryContentCatalogGateway({ registry });
  const logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() };
  const app = express();
  app.use('/api/v1/content', createContentRouter({
    contentDiscovery: new ContentDiscoveryService({ contentCatalog, logger }), logger,
  }));
  return { app, contentCatalog, logger, httpClient };
}

describe('GET /api/v1/content/manifest/:source/*', () => {
  it('answers a valid manifest for a Komga book', async () => {
    const { app } = station({ book, pages });
    const res = await request(app).get('/api/v1/content/manifest/komga/BOOK1').expect(200);

    expect(validatePageManifest(res.body)).toEqual({ valid: true, errors: [] });
    expect(res.body).toMatchObject({ title: 'August 2010', totalPages: 3, readingDirection: 'ltr', credits: [] });
    expect(res.body.pages[2]).toEqual({
      index: 3, url: '/api/v1/proxy/komga/page/BOOK1/3', thumbnail: '/api/v1/proxy/komga/page/BOOK1/3?w=300', width: 3200, height: 4810,
      label: 'Page 3', description: 'Scanned page 3 of 3',
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers the same manifest for the compound id form', async () => {
    const { app } = station({ book, pages });
    const res = await request(app).get('/api/v1/content/manifest/komga:BOOK1').expect(200);
    expect(res.body.totalPages).toBe(3);
  });

  it('answers 502 with the error body when Komga fails, and no manifest', async () => {
    const { app, logger } = station({ book, pages: new Error('ECONNREFUSED') });
    const res = await request(app).get('/api/v1/content/manifest/komga/BOOK1').expect(502);

    expect(res.body).toEqual({ error: 'Page manifest unavailable', code: 'manifest_unavailable', source: 'komga', localId: 'BOOK1' });
    expect(logger.warn).toHaveBeenCalledWith('content.manifest.failed', expect.objectContaining({ source: 'komga', localId: 'BOOK1', error: 'ECONNREFUSED' }));
  });

  it('answers 502 when Komga lists no pages', async () => {
    const { app } = station({ book, pages: [] });
    const res = await request(app).get('/api/v1/content/manifest/komga/BOOK1').expect(502);
    expect(res.body.code).toBe('manifest_unavailable');
    expect(res.body.pages).toBeUndefined();
  });

  it('answers 404 for an unknown source and for a source without page manifests', async () => {
    const { app } = station({ book, pages });
    const unknown = await request(app).get('/api/v1/content/manifest/nowhere/1').expect(404);
    expect(unknown.body).toEqual({ error: 'Unknown source: nowhere' });
    const plain = await request(app).get('/api/v1/content/manifest/plain/1').expect(404);
    expect(plain.body).toEqual({ error: 'No page manifest for this item', code: 'no_manifest', source: 'plain', localId: '1' });
  });
});

describe('a Komga book through the play answer', () => {
  it('resolves to readable_paged and carries manifestUrl and totalPages', async () => {
    const { contentCatalog } = station({ book, pages });
    const resolution = contentCatalog.resolveSource('komga', 'BOOK1');
    const item = await contentCatalog.getItem(resolution);
    const descriptor = contentCatalog.describeItem(item, resolution);
    expect(descriptor.format).toBe('readable_paged');

    const play = new PlayResponseService({ mediaProgressMemory: null }).toPlayResponse(item, null, { descriptor });
    expect(play).toMatchObject({
      id: 'komga:BOOK1', format: 'readable_paged', totalPages: 3,
      manifestUrl: '/api/v1/content/manifest/komga/BOOK1',
    });
  });
});
