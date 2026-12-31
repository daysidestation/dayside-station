import dns from 'node:dns';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebContentAdapter } from './WebContentAdapter.mjs';
import { createFeedRouter } from '../api/feed.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('remote files served from the station origin', () => {
  let remote;
  let app;

  beforeEach(() => {
    vi.spyOn(dns.promises, 'lookup').mockImplementation(async () => [{ address: '93.184.216.34', family: 4 }]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(remote.body, {
      status: 200, headers: remote.type ? { 'content-type': remote.type } : {},
    })));
    const adapter = new WebContentAdapter({ logger, httpClient: {} });
    const stub = {};
    app = express().use('/feed', createFeedRouter({
      feedContentService: adapter, feedPrincipalResolver: { resolve: () => 'alpha' },
      feedReaderService: stub, headlineService: stub, feedAssemblyService: stub,
      feedReaderTimelineService: stub, feedScrollSessionService: stub, logger,
    }));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  const get = route => request(app).get(`/feed/${route}?url=${encodeURIComponent('https://remote.example/a')}`)
    .buffer(true).parse((res, done) => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => done(null, Buffer.concat(chunks))); });

  const script = '<script>alert(1)</script>';

  it.each(['text/html', 'application/xhtml+xml', 'text/xml', 'image/png, text/html'])('/image never passes %s through', async (type) => {
    remote = { type, body: script };
    const res = await get('image');
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(res.body.toString()).not.toContain('alert');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('/icon answers 404 for a page', async () => {
    remote = { type: 'text/html; charset=utf-8', body: script };
    expect((await get('icon')).status).toBe(404);
  });

  it.each(['image', 'icon'])('/%s serves a remote SVG sandboxed', async (route) => {
    remote = { type: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg">${script}</svg>` };
    const res = await get(route);
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(['image', 'icon'])('/%s still serves pictures, including an unlabelled one', async (route) => {
    for (const type of ['IMAGE/PNG', 'application/octet-stream', null]) {
      remote = { type, body: PNG };
      const res = await request(app).get(`/feed/${route}?url=${encodeURIComponent(`https://remote.example/${type}`)}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
    }
  });
});
