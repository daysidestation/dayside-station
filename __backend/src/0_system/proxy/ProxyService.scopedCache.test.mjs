import { afterEach, describe, expect, it } from 'vitest';
import http, { request as memoryRequest } from '../../../../tests/_lib/memory-http/proxy-memory-transport.mjs';
import express from 'express';
import { ProxyService } from './ProxyService.mjs';

// The proxy router marks a scoped answer `private, no-store`; an adapter's or
// upstream's public, immutable cache header must not replace it.

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
const close = (server) => new Promise((resolve) => (server ? server.close(resolve) : resolve()));
const PUBLIC = 'public, max-age=31536000, immutable';

describe('ProxyService — cache headers of scoped answers', () => {
  let upstream; let proxyApp;
  afterEach(async () => { await close(proxyApp); await close(upstream); proxyApp = null; upstream = null; });

  async function ask(path, { scoped, adapter = {} }) {
    upstream = await listen(http.createServer((req, res) => {
      if (req.url === '/moved') { res.writeHead(302, { location: '/plain' }); res.end(); return; }
      if (req.url === '/missing') { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'public, max-age=60', expires: 'Thu, 01 Dec 2094 16:00:00 GMT' });
      res.end('body');
    }));
    const service = new ProxyService({ request: memoryRequest, logger: { debug() {}, info() {}, warn() {}, error() {} } });
    const port = upstream.address().port;
    service.register({
      getServiceName: () => 'r',
      getBaseUrl: () => `http://127.0.0.1:${port}`,
      isConfigured: () => true,
      getRetryConfig: () => ({ maxRetries: 0, delayMs: 0 }),
      getResponseHeaders: () => ({ 'Cache-Control': PUBLIC }),
      ...adapter,
    });
    const app = express();
    app.use((req, res, next) => { if (scoped) res.set('Cache-Control', 'private, no-store'); next(); });
    app.use('/p', service.createMiddleware('r'));
    proxyApp = await listen(http.createServer(app));
    return new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: proxyApp.address().port, path: `/p${path}` }, (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve(res.headers));
      }).on('error', reject);
    });
  }

  const cases = [
    ['a forwarded answer', '/plain', {}],
    ['a rewritten body', '/plain', { getBodyRewriter: () => (text) => text }],
    ['a followed redirect', '/moved', { getMaxRedirects: () => 2 }],
    ['an image placeholder', '/missing', { getErrorFallback: () => true }],
  ];

  it.each(cases)('keeps private, no-store on %s', async (_name, path, adapter) => {
    const headers = await ask(path, { scoped: true, adapter });
    expect(headers['cache-control']).toBe('private, no-store');
    expect(headers.expires).toBeUndefined();
  });

  it('leaves the cache header alone for an unscoped request', async () => {
    expect((await ask('/plain', { scoped: false }))['cache-control']).toBe(PUBLIC);
  });
});
