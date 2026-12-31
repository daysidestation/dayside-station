import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createProxyRouter } from './proxy.mjs';

describe('proxy router error bodies', () => {
  it('does not tell the caller where a missing file should be on the server', async () => {
    const warnings = [];
    const app = express().use('/proxy', createProxyRouter({
      proxyMediaService: { getLocalContentMedia: async () => ({ kind: 'disk_missing', path: '/srv/private/media/talks/gone.mp4' }) },
      logger: { debug() {}, info() {}, warn: (event, data) => warnings.push([event, data]), error() {} },
    }));
    const res = await request(app).get('/proxy/local-content/stream/talk/series/gone');
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('/srv/');
    expect(res.body).toEqual({ error: 'Media file not found on disk', type: 'talk', path: 'series/gone' });
    expect(warnings).toEqual([['proxy.local-content.disk-missing', { type: 'talk', file: '/srv/private/media/talks/gone.mp4' }]]);
  });
});
