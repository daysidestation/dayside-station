/**
 * The restart page in a real browser with the real service worker. The spec
 * runs its own small station, so a "restart" is one flag: behind the gateway
 * every request gets the proxy's bare page, and with no network it is dropped.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

const file = name => readFileSync(fileURLToPath(new URL(`../../../../frontend/public/${name}`, import.meta.url)));
const station = { state: 'up', pages: [], checks: 0 };
let server;
let origin;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://station.test');
    // By path: Firefox does not mark a worker's own request as a navigation.
    const page = !/\.[a-z]+$/.test(pathname);
    if (pathname === '/build.txt') station.checks += 1;
    else if (page) station.pages.push(req.url);
    if (station.state === 'offline') return req.socket.destroy();
    const send = (status, type, body, headers) => { res.writeHead(status, { 'Content-Type': type, ...headers }); res.end(body); };
    if (station.state === 'gateway' || (station.state === 'flapping' && pathname !== '/build.txt')) {
      return send(502, 'text/html', '<center><h1>502 Bad Gateway</h1></center><hr><center>openresty</center>');
    }
    const own = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
    if (pathname === '/build.txt') return send(200, 'text/plain; charset=utf-8', 'build', own);
    if (pathname === '/sw.js') return send(200, 'text/javascript', file('sw.js'), own);
    if (pathname === '/restarting.html') return send(200, 'text/html; charset=utf-8', file('restarting.html'), own);
    if (pathname === '/manifest.json') return send(200, 'application/json', '{}', own);
    return send(200, 'text/html; charset=utf-8', `<!doctype html><title>App</title><h1>App at ${pathname}</h1>`, { ...own, 'Cache-Control': 'no-store' });
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); });

test.beforeEach(async ({ page }) => {
  Object.assign(station, { state: 'up', pages: [], checks: 0 });
  await page.goto(origin + '/');
  await page.evaluate(async () => {
    const claimed = navigator.serviceWorker.controller
      || new Promise(done => { navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }); });
    await navigator.serviceWorker.register('/sw.js?v=test', { scope: '/' });
    await claimed;
  });
});

test('a restart shows our page and then opens the page that was asked for', async ({ page }) => {
  station.state = 'gateway';
  const asked = origin + '/admin/household?tab=2#row-7';
  await page.goto(asked);
  await expect(page.getByText('The station is restarting')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Dayside Station' })).toBeVisible();
  // The words are for a screen reader: only the mark is seen.
  expect((await page.getByRole('status').boundingBox()).width).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect.poll(() => station.checks, { timeout: 15_000 }).toBeGreaterThan(1);
  // Waiting does not reload the page.
  expect(station.pages.filter(url => url.startsWith('/admin'))).toHaveLength(1);
  station.state = 'up';
  await expect(page.getByRole('heading', { name: 'App at /admin/household' })).toBeVisible({ timeout: 15_000 });
  expect(page.url()).toBe(asked);
  // One more request opened it, and nothing opens it again.
  await page.waitForTimeout(8_000);
  expect(station.pages.filter(url => url.startsWith('/admin'))).toEqual(['/admin/household?tab=2', '/admin/household?tab=2']);
});

test('no network says so, follows the outage as it changes, and recovers', async ({ page }) => {
  station.state = 'offline';
  await page.goto(origin + '/fitness');
  await expect(page.getByText('The station can’t be reached')).toBeVisible();
  station.state = 'gateway';
  await expect(page.getByText('The station is restarting')).toBeVisible({ timeout: 25_000 });
  station.state = 'up';
  await expect(page.getByRole('heading', { name: 'App at /fitness' })).toBeVisible({ timeout: 15_000 });
});

test('after three minutes it shows the words and offers a button that works', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('dayside.restart.since', JSON.stringify({ since: Date.now() - 200_000, seen: Date.now() })));
  station.state = 'gateway';
  await page.goto(origin + '/admin');
  await expect.poll(async () => (await page.getByRole('status').boundingBox()).width).toBeGreaterThan(50);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await expect(page.getByText('The station is restarting')).toBeVisible();
  station.state = 'up';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'App at /admin' })).toBeVisible({ timeout: 5_000 });
});

test('a station that answers the check but not the page is not reloaded in a loop', async ({ page }) => {
  station.state = 'flapping';
  await page.goto(origin + '/admin');
  await page.waitForTimeout(20_000);
  // The first request, then at most one after about 3 s and one after about 8 to 12 s more.
  expect(station.pages.filter(url => url === '/admin').length).toBeLessThanOrEqual(3);
  await expect(page.getByText('The station is restarting')).toBeVisible();
});

test('text sent from the share sheet waits in the address', async ({ page }) => {
  station.state = 'gateway';
  await page.evaluate(() => {
    const form = Object.assign(document.createElement('form'), { method: 'post', action: '/share', enctype: 'multipart/form-data' });
    form.append(Object.assign(document.createElement('input'), { name: 'text', value: 'an article' }));
    document.body.append(form);
    form.submit();
  });
  await expect(page.getByText('The station is restarting')).toBeVisible();
  expect(page.url()).toBe(origin + '/share#text=an+article');
  station.state = 'up';
  await expect(page.getByRole('heading', { name: 'App at /share' })).toBeVisible({ timeout: 15_000 });
  expect(page.url()).toBe(origin + '/share#text=an+article');
});
