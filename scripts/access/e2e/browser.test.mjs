// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { openBrowser, ORIGIN } from './browser.mjs';

it('installs the session cookie before the page can request its identity', async ({ onTestFinished }) => {
  const server = createServer((_req, res) => {
    res.writeHead(204, { 'Set-Cookie': 'session=synthetic; HttpOnly; Secure; Path=/; SameSite=Lax' });
    res.end();
  }).listen(0, '127.0.0.1');
  onTestFinished(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');

  // Record the exact point the page can resume, independent of Chromium scheduling.
  let intercept;
  const installed = [];
  const context = {
    routeWebSocket() {}, newPage() {},
    route(_pattern, handler) { intercept = handler; },
    async addCookies(cookies) { await Promise.resolve(); installed.push(...cookies); },
  };
  const launch = vi.spyOn(chromium, 'launch').mockResolvedValue({ newContext: () => context });
  onTestFinished(() => launch.mockRestore());
  const browser = await openBrowser({ host: 'default.test', port: server.address().port });
  await browser.visitor();
  const received = [];
  await intercept({
    request: () => ({ url: () => ORIGIN + '/api/v1/auth/session', method: () => 'POST',
      allHeaders: () => ({}), postDataBuffer: () => null }),
    fulfill: ({ status, headers }) => received.push({ status, headers, cookies: [...installed] }),
    abort: async () => { throw new Error('Unexpected abort'); },
  });
  expect(received).toMatchObject([{ status: 204, cookies: [{ name: 'session', httpOnly: true, secure: true }] }]);
  expect(received[0].headers).not.toHaveProperty('set-cookie');
});
