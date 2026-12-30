import { expect, test } from '@playwright/test';
import { silentWave } from '../../../_fixtures/media/silentWave.mjs';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ viewport: { width: 390, height: 850 }, serviceWorkers: 'block' });

async function openMedia(page, baseURL, { firstUse = false } = {}) {
  const origin = new URL(baseURL).origin;
  const audio = silentWave(30);
  const playbackCommands = [];
  let connection;
  await page.context().route('**/*', route => (
    new URL(route.request().url()).origin === origin ? route.fallback() : route.abort()
  ));
  if (firstUse) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
  await page.routeWebSocket('**/ws', socket => {
    connection = socket;
    socket.onMessage(raw => {
      const message = JSON.parse(raw);
      if (/^(device-control|client-control):/.test(message.topic || '')) playbackCommands.push(message);
    });
  });
  await page.route('**/fixture-audio.wav', route => route.fulfill({ contentType: 'audio/wav', body: audio }));
  await page.route('**/api/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (isShellRead(path)) return route.fulfill({ json: shellAnswer(path) });
    if (path.endsWith('/device/config')) {
      return route.fulfill({ json: { devices: { fixture: { name: 'Fixture screen', fleet: true, content_control: { provider: 'fixture' }, device_control: { driver: 'fixture' } } } } });
    }
    if (path.endsWith('/device/fixture/off')) playbackCommands.push(path);
    if (path.endsWith('/play/plex:42')) return route.fulfill({ json: {
      id: 'plex:42', contentId: 'plex:42', title: 'Persistent local fixture',
      format: 'audio', mediaType: 'audio', mediaUrl: '/fixture-audio.wav', duration: 30,
    } });
    return route.fulfill({ json: {} });
  });

  await page.goto('/library?play=plex%3A42');
  const localMedia = await page.waitForFunction(() => [...document.querySelectorAll('audio,video')]
    .find(media => media.currentSrc.includes('fixture-audio.wav') && !media.paused && media.currentTime > 0));
  const playbackTime = () => localMedia.evaluate(media => media.isConnected && !media.paused ? media.currentTime : -1);
  await expect.poll(() => Boolean(connection)).toBe(true);
  return { playbackTime, playbackCommands, connection };
}

const openers = [
  { menu: 'Whole house', opener: 'mini-house-menu', item: 'Pause all', area: 'Catalog', page: 'catalog' },
  { menu: 'screen stop options', opener: 'fleet-stop-more-fixture', item: 'Stop and turn the screen off', area: 'Devices', page: 'devices' },
];

for (const fixture of openers) {
  test(`Media ${fixture.menu} menu owns Escape before Back without dispatching`, async ({ page, baseURL }) => {
    const { playbackTime, playbackCommands, connection } = await openMedia(page, baseURL);
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: fixture.area, exact: true }).click();
    const view = new RegExp(`/library/${fixture.page}`);
    await expect(page).toHaveURL(view);
    if (fixture.page === 'devices') {
      await expect(page.getByTestId('fleet-peek-fixture')).toBeVisible();
      connection.send(JSON.stringify({
        topic: 'device-state:fixture', deviceId: 'fixture', ts: new Date().toISOString(),
        snapshot: { state: 'playing', currentItem: { contentId: 'plex:123', title: 'Remote fixture', duration: 120 } },
      }));
    }

    const opener = page.getByTestId(fixture.opener);
    await opener.press('Enter');
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: fixture.item, exact: true })).toBeEnabled();
    await expect.poll(() => menu.evaluate(node => node.contains(document.activeElement))).toBe(true);
    const beforeEscape = await playbackTime();

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page).toHaveURL(view);
    await expect.poll(playbackTime).toBeGreaterThan(beforeEscape);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('home-view')).toBeVisible();
    const afterBack = await playbackTime();
    expect(afterBack).toBeGreaterThan(0);
    await expect.poll(playbackTime).toBeGreaterThan(afterBack);
    expect(playbackCommands).toEqual([]);
  });
}

test('Media closes the naming form and cast settings before Browse Back', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  const { playbackTime, playbackCommands } = await openMedia(page, baseURL, { firstUse: true });
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Catalog', exact: true }).click();
  await expect(page).toHaveURL(/\/library\/catalog/);
  await page.getByRole('button', { name: 'Name this device' }).click();
  const firstUse = page.getByRole('dialog', { name: 'Name this device' });
  await firstUse.getByRole('textbox', { name: 'Device name' }).focus();
  const beforeEscape = await playbackTime();
  await page.keyboard.press('Escape');
  await expect(firstUse).toBeHidden();
  await expect(page).toHaveURL(/\/library\/catalog/);

  const cast = page.getByRole('button', { name: /Change where things play/ });
  await cast.press('Enter');
  const preferences = page.getByRole('menu', { name: /Change where things play/ });
  await preferences.getByRole('menuitem', { name: /Fixture screen/ }).focus();
  await page.keyboard.press('Escape');
  await expect(preferences).toBeHidden();
  await expect(cast).toBeFocused();
  await expect(page).toHaveURL(/\/library\/catalog/);

  // Pointer dismissal should keep the focus chosen by the new click.
  await cast.click();
  await expect(preferences).toBeVisible();
  const search = page.getByRole('textbox', { name: 'Search the library…', exact: true });
  await search.click();
  await expect(preferences).toBeHidden();
  await expect(search).toBeFocused();
  await cast.press('Escape');
  await expect(page.getByTestId('home-view')).toBeVisible();
  await expect.poll(playbackTime).toBeGreaterThan(beforeEscape);
  expect(playbackCommands).toEqual([]);
});

test('Media Play on a screen returns focus before Browse Back without sending a command', async ({ page, baseURL }) => {
  const { playbackTime, playbackCommands } = await openMedia(page, baseURL);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Catalog', exact: true }).click();
  await expect(page).toHaveURL(/\/library\/catalog/);
  const opener = page.getByRole('button', { name: 'Play on a screen', exact: true });
  await opener.press('Enter');
  const panel = page.getByTestId('fling-panel');
  await panel.getByRole('button', { name: 'Fixture screen' }).focus();
  const beforeEscape = await playbackTime();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(page).toHaveURL(/\/library\/catalog/);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home-view')).toBeVisible();
  await expect.poll(playbackTime).toBeGreaterThan(beforeEscape);
  expect(playbackCommands).toEqual([]);
});

test('browser Back closes an open device list first, then goes to the page before', async ({ page, baseURL }) => {
  await openMedia(page, baseURL);
  await page.goto('/library/item/plex:42');
  const item = page.getByTestId('detail-view');
  await expect(item).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Devices', exact: true }).click();
  const devices = page.getByTestId('fleet-view');
  await expect(devices).toBeVisible();
  await page.getByTestId('search-destination-chip').click();
  const list = page.getByRole('menu', { name: /Change where things play/ });
  await expect(list).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(list).toBeHidden();
  await expect(devices).toBeVisible();
  await expect(page).toHaveURL(/\/library\/devices(\?|$)/);
  await page.evaluate(() => window.history.back());
  await expect(item).toBeVisible();
  await expect(page).toHaveURL(/\/library\/item\//);
});
