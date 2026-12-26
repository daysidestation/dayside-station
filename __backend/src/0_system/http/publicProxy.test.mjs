import http from 'node:http';
import net from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { publicProxy } from './publicProxy.mjs';

let home, port;
beforeAll(async () => {
  home = http.createServer((req, res) => res.end(`home ${req.url} ${req.headers.host}`));
  await new Promise((done) => home.listen(0, '127.0.0.1', done));
  port = home.address().port;
});
afterAll(() => home.close());

const through = async (proxy, method, path) => {
  const { hostname, port: at } = new URL(await proxy());
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port: at, method, path, agent: false });
    req.on('error', reject);
    req.on('response', (res) => { let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve([res.statusCode, body])); });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); resolve([res.statusCode, '']); return; }
      let body = '';
      socket.on('data', (d) => { body += d; }).on('close', () => resolve([200, body.split('\r\n\r\n')[1]]));
      socket.write('GET /t HTTP/1.1\r\nHost: t\r\nConnection: close\r\n\r\n');
    });
    req.end();
  });
};

it('refuses the household network, by number and by name, for plain and tunnelled requests', async () => {
  const proxy = publicProxy();
  for (const host of ['127.0.0.1', '[::1]', 'localhost', '192.168.1.1', '169.254.169.254']) {
    expect((await through(proxy, 'GET', `http://${host}:${port}/x`))[0], host).toBe(403);
    expect((await through(proxy, 'CONNECT', `${host}:${port}`))[0], host).toBe(403);
  }
  expect((await through(proxy, 'GET', 'ftp://example.org/'))[0]).toBe(403);
});

it('connects to the very address it checked', async () => {
  // Both lead to the test server only because the check answered with its number.
  const proxy = publicProxy({ address: async (name) => { if (name !== 'media.example') throw new Error('blocked'); return '127.0.0.1'; } });
  expect(await through(proxy, 'GET', `http://media.example:${port}/f?a=1`)).toEqual([200, `home /f?a=1 media.example:${port}`]);
  expect((await through(proxy, 'CONNECT', `media.example:${port}`))[1]).toContain('home /t t');
  expect((await through(proxy, 'CONNECT', `other.example:${port}`))[0]).toBe(403);
});

it('is one proxy however often it is asked for, on this computer only', async () => {
  const proxy = publicProxy();
  const [a, b] = await Promise.all([proxy(), proxy()]);
  expect(a).toBe(b);
  expect(net.isIP(new URL(a).hostname)).toBe(4);
  expect(new URL(a).hostname).toBe('127.0.0.1');
});
