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

async function interceptedBrowser(onTestFinished) {
  let intercept;
  const context = {
    routeWebSocket() {}, newPage() {},
    route(_pattern, handler) { intercept = handler; },
  };
  const close = vi.fn(async () => {});
  const launch = vi.spyOn(chromium, 'launch').mockResolvedValue({ newContext: () => context, close });
  onTestFinished(() => launch.mockRestore());
  const browser = await openBrowser({ host: 'default.test' });
  await browser.visitor();
  const allHeaders = vi.fn();
  const postDataBuffer = vi.fn(() => { throw new Error('Unexpected forwarding'); });
  const route = {
    request: () => ({ url: () => ORIGIN + '/api/v1/auth/me', method: () => 'GET', allHeaders, postDataBuffer }),
    abort: vi.fn(async () => {}), fulfill: vi.fn(),
  };
  return { browser, close, intercept, route, allHeaders, postDataBuffer };
}

it('finishes shutdown with a pending header lookup that rejects on context closure', async ({ onTestFinished }) => {
  const { browser, close, intercept, route, allHeaders, postDataBuffer } = await interceptedBrowser(onTestFinished);
  const headers = Promise.withResolvers();
  allHeaders.mockReturnValue(headers.promise);
  const pending = intercept(route);
  expect(allHeaders).toHaveBeenCalledOnce();
  await browser.close();
  expect(close).toHaveBeenCalledOnce();
  headers.reject(new Error('Header lookup failed'));
  await expect(pending).resolves.toBeUndefined();
  expect(postDataBuffer).not.toHaveBeenCalled();
  expect(route.fulfill).not.toHaveBeenCalled();
});

it('does not forward a request whose headers arrive after shutdown starts', async ({ onTestFinished }) => {
  const { browser, close, intercept, route, allHeaders, postDataBuffer } = await interceptedBrowser(onTestFinished);
  const headers = Promise.withResolvers();
  const closed = Promise.withResolvers();
  close.mockReturnValue(closed.promise);
  allHeaders.mockReturnValue(headers.promise);
  const pending = intercept(route);
  const closing = browser.close();
  headers.resolve({});
  await pending;
  closed.resolve();
  await closing;
  expect(postDataBuffer).not.toHaveBeenCalled();
  expect(route.fulfill).not.toHaveBeenCalled();
});

it('surfaces the same header lookup failure during normal operation', async ({ onTestFinished }) => {
  const { browser, intercept, route, allHeaders, postDataBuffer } = await interceptedBrowser(onTestFinished);
  const failure = new Error('Header lookup failed');
  allHeaders.mockRejectedValue(failure);
  await expect(intercept(route)).rejects.toBe(failure);
  expect(postDataBuffer).not.toHaveBeenCalled();
  await browser.close();
});

it('aborts foreign origins before reading headers', async ({ onTestFinished }) => {
  const { browser, intercept, route, allHeaders, postDataBuffer } = await interceptedBrowser(onTestFinished);
  route.request = () => ({ url: () => 'https://other.test/', allHeaders, postDataBuffer });
  await intercept(route);
  expect(route.abort).toHaveBeenCalledOnce();
  expect(allHeaders).not.toHaveBeenCalled();
  expect(postDataBuffer).not.toHaveBeenCalled();
  await browser.close();
});
