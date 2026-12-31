// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createCatalogRouter } from './catalog.mjs';

const serve = (title) => {
  const app = express();
  app.use('/catalog', createCatalogRouter({
    contentExpression: { fromQuery: () => ({}) },
    generateCatalog: async () => ({ kind: 'ok', value: { title, pdf: Buffer.from('%PDF-') } }),
    logger: { error() {} },
  }));
  return request(app).get('/catalog/plex/1');
};

describe('catalog file name', () => {
  it('stays one quoted name whatever the list is called', async () => {
    for (const title of ['A "quoted"; filename="x.exe', 'Line\r\nBreak', 'Música — 音楽', 'back\\slash']) {
      const response = await serve(title);
      expect(response.status, title).toBe(200);
      expect(response.headers['content-disposition']).toMatch(/^inline; filename="[^"\\]*\.pdf"(; filename\*=UTF-8''[A-Za-z0-9%._~-]+\.pdf)?$/);
    }
  });

  it('keeps a plain name as it was', async () => {
    expect((await serve('Road Trip')).headers['content-disposition']).toBe('inline; filename="Road Trip.pdf"');
  });
});
