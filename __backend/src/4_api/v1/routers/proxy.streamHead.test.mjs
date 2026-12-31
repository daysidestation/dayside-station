// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createProxyRouter } from './proxy.mjs';

describe('HEAD /stream', () => {
  it('answers with the headers and releases the upstream body unread', async () => {
    const cancel = vi.fn(async () => {});
    const getReader = vi.fn(() => ({ read: async () => ({ done: true }) }));
    const app = express();
    app.use(createProxyRouter({
      dynamicStreamService: { open: async () => ({
        kind: 'stream', host: 'example.test', status: 200, contentType: 'audio/mpeg',
        acceptRanges: 'bytes', contentLength: '1234', body: { getReader, cancel },
      }) },
    }));
    const res = await request(app).head('/stream?src=https://example.test/a.mp3').expect(200);
    expect(res.headers['content-type']).toContain('audio/mpeg');
    expect(res.headers['content-length']).toBe('1234');
    expect(getReader).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });
});
