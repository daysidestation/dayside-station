// @vitest-environment node
import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createStaticRouter } from './static.mjs';

const image = { contentType: 'image/png', size: 3, buffer: Buffer.from('png') };
function harness(gate) {
  const app = express();
  if (gate) app.use((req, res, next) => { res.set('Cache-Control', gate); next(); });
  app.use(createStaticRouter({ staticAssetService: { getImage: async () => image } }));
  return app;
}
const paths = ['/users/sample', '/equipment/sample', '/entropy/sample', '/art/a/b.png', '/img/a/b.png'];

describe('static image caching', () => {
  it.each(paths)('%s stays private when the request was admitted privately', async path => {
    const res = await request(harness('private, no-store')).get(path).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it.each(paths)('%s is publicly cacheable otherwise', async path => {
    const res = await request(harness()).get(path).expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });
});
