import { afterEach, describe, expect, it } from 'vitest';
import http, { request as memoryRequest } from '../../../../tests/_lib/memory-http/proxy-memory-transport.mjs';
import express from 'express';
import { ProxyService } from './ProxyService.mjs';

// The proxy copied every request header upstream, so the caller's session
// cookie and Authorization header went to the upstream (and to wherever a
// redirect pointed). An upstream is signed into with the adapter's own
// credentials, never with the caller's.

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
const close = (server) => new Promise((resolve) => (server ? server.close(resolve) : resolve()));
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

describe('ProxyService — caller credentials stay here', () => {
  let upstream; let proxyApp;
  afterEach(async () => { await close(proxyApp); await close(upstream); proxyApp = null; upstream = null; });

  async function through(adapter, path, handler) {
    const seen = [];
    upstream = await listen(http.createServer((req, res) => {
      // The fixture transport keeps header names as written; a real server lower-cases them.
      seen.push({ url: req.url, headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v])) });
      if (handler?.(req, res)) return;
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    }));
    const port = upstream.address().port;
    const service = new ProxyService({ request: memoryRequest, logger: quiet });
    service.register({
      getServiceName: () => 'u',
      getBaseUrl: () => `http://127.0.0.1:${port}`,
      isConfigured: () => true,
      getRetryConfig: () => ({ maxRetries: 0, delayMs: 0 }),
      ...adapter,
    });
    const app = express();
    app.use('/p', service.createMiddleware('u'));
    proxyApp = await listen(http.createServer(app));
    const status = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no response')), 2000);
      http.get({
        host: '127.0.0.1', port: proxyApp.address().port, path,
        headers: {
          cookie: 'session=caller-session; station=caller-station',
          authorization: 'Bearer caller-token',
          'proxy-authorization': 'Basic caller-proxy',
          range: 'bytes=0-1',
          'x-client-hint': 'kept',
        },
      }, (res) => { res.resume(); res.on('end', () => { clearTimeout(t); resolve(res.statusCode); }); }).on('error', reject);
    });
    return { status, seen };
  }

  it('sends neither the caller cookie nor the caller Authorization upstream', async () => {
    const { status, seen } = await through({}, '/p/thing');
    expect(status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0].headers.cookie).toBeUndefined();
    expect(seen[0].headers.authorization).toBeUndefined();
    expect(seen[0].headers['proxy-authorization']).toBeUndefined();
    // Everything else the client sent still travels.
    expect(seen[0].headers.range).toBe('bytes=0-1');
    expect(seen[0].headers['x-client-hint']).toBe('kept');
  });

  it("still signs into the upstream with the adapter's own credentials", async () => {
    const { seen } = await through({
      getAuthHeaders: () => ({ Authorization: 'Bearer upstream-token', 'X-API-Key': 'upstream-key' }),
      getAuthParams: () => ({ 'X-Upstream-Token': 'upstream-param' }),
    }, '/p/thing');
    expect(seen[0].headers.authorization).toBe('Bearer upstream-token');
    expect(seen[0].headers['x-api-key']).toBe('upstream-key');
    expect(seen[0].url).toContain('X-Upstream-Token=upstream-param');
    expect(seen[0].headers.cookie).toBeUndefined();
  });

  it('keeps them back from a followed redirect as well', async () => {
    const { status, seen } = await through({ getMaxRedirects: () => 2 }, '/p/a', (req, res) => {
      if (!req.url.startsWith('/a')) return false;
      res.writeHead(302, { location: '/b' }); res.end();
      return true;
    });
    expect(status).toBe(200);
    expect(seen.map((s) => s.url)).toEqual(['/a', '/b']);
    for (const hop of seen) {
      expect(hop.headers.cookie).toBeUndefined();
      expect(hop.headers.authorization).toBeUndefined();
    }
  });
});
