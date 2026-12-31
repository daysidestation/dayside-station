// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createContentRouter } from './content.mjs';
import { createDisplayRouter } from './display.mjs';

const SECRET = '/srv/household/auth/token.yml';
const fail = async () => { throw new Error(`ENOENT: ${SECRET}`); };
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const content = () => {
  const app = express();
  app.use('/content', createContentRouter({
    contentQueryService: {
      search: fail, list: fail,
      searchStream: () => (async function* stream() { await fail(); })(),
    },
    logger,
  }));
  return app;
};

describe('server failures say nothing about the server', () => {
  it('in search, list and the search stream', async () => {
    for (const url of ['/content/query/search?text=abc', '/content/query/list?from=playlists', '/content/query/search/stream?text=abc']) {
      const response = await request(content()).get(url);
      expect(response.text, url).toMatch(/failed/);
      expect(response.text, url).not.toContain(SECRET);
    }
  });

  it('in a thumbnail', async () => {
    const app = express();
    app.use('/display', createDisplayRouter({
      contentAccessService: { display: async () => ({ kind: 'failed', error: new Error(SECRET) }) }, logger,
    }));
    const response = await request(app).get('/display/plex:7');
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Thumbnail unavailable' });
  });
});
