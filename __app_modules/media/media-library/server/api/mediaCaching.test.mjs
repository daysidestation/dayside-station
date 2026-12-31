// @vitest-environment node
import { Readable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createLocalRouter } from './local.mjs';
import { createStreamRouter } from './stream.mjs';

const found = { execute: async () => ({ kind: 'found', resource: { size: 3, mimeType: 'audio/mpeg', open: () => Readable.from(['abc']) } }) };
const urls = ['/local/stream/a.mp3', '/local/thumbnail/a.jpg', '/stream/ambient/1', '/stream/singalong/hymn/1', '/stream/readalong/talks/a'];

const mount = (mark) => {
  const app = express();
  // What the access layer does for a shared screen or a service before the handler.
  if (mark) app.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  app.use('/local', createLocalRouter({ getLocalMediaResource: found, getLocalMediaThumbnail: found }));
  app.use('/stream', createStreamRouter({ getContentMediaResource: found, logger: {} }));
  return app;
};

describe('household media caching', () => {
  it('is never offered to a shared cache', async () => {
    for (const url of urls) {
      const response = await request(mount(false)).get(url);
      expect(response.headers['cache-control'], url).toBe('private, max-age=31536000');
    }
  });

  it('keeps the no-store the access layer set', async () => {
    for (const url of urls) {
      const response = await request(mount(true)).get(url);
      expect(response.headers['cache-control'], url).toBe('private, no-store');
    }
  });
});
