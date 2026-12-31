import { afterEach, describe, expect, it } from 'vitest';
import http, { request as memoryRequest } from '../../../../tests/_lib/memory-http/proxy-memory-transport.mjs';
import express from 'express';
import { ProxyService } from './ProxyService.mjs';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
const close = (server) => new Promise((resolve) => (server ? server.close(resolve) : resolve()));

describe('ProxyService — adapter auth on followed redirects', () => {
  const servers = [];
  afterEach(async () => { await Promise.all(servers.splice(0).map(close)); });

  const serve = async (handler) => {
    const server = await listen(http.createServer(handler));
    servers.push(server);
    return server;
  };

  /** Walks `hops` as redirects and returns the auth header each request carried. */
  async function walk(hops) {
    const seen = [];
    const ports = {};
    const handler = (name) => (req, res) => {
      seen.push([name, req.url, req.headers['x-api-key'] ?? null]);
      const next = hops[seen.length - 1];
      if (next) { res.writeHead(302, { location: next(ports) }); res.end(); return; }
      res.writeHead(200);
      res.end('final');
    };
    for (const name of ['home', 'other']) ports[name] = (await serve(handler(name))).address().port;
    const service = new ProxyService({ request: memoryRequest, logger: { debug() {}, info() {}, warn() {}, error() {} } });
    service.register({
      getServiceName: () => 'r',
      getBaseUrl: () => `http://127.0.0.1:${ports.home}`,
      isConfigured: () => true,
      getAuthHeaders: () => ({ 'x-api-key': 'sample-key' }),
      getMaxRedirects: () => 3,
      getRetryConfig: () => ({ maxRetries: 0, delayMs: 0 }),
    });
    const app = express();
    app.use('/p', service.createMiddleware('r'));
    const front = await serve(app);
    await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: front.address().port, path: '/p/a' }, (res) => {
        res.on('data', () => {});
        res.on('end', resolve);
      }).on('error', reject);
    });
    return seen;
  }

  it('signs in on a redirect that stays on the adapter origin', async () => {
    expect(await walk([() => '/b', ({ home }) => `http://127.0.0.1:${home}/c`])).toEqual([
      ['home', '/a', 'sample-key'], ['home', '/b', 'sample-key'], ['home', '/c', 'sample-key'],
    ]);
  });

  it('signs in only at the adapter origin when a redirect leads elsewhere', async () => {
    expect(await walk([({ other }) => `http://127.0.0.1:${other}/b`, () => '/c', ({ home }) => `http://127.0.0.1:${home}/d`])).toEqual([
      ['home', '/a', 'sample-key'], ['other', '/b', null], ['other', '/c', null], ['home', '/d', 'sample-key'],
    ]);
  });
});
