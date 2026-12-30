import { expect, test } from '@playwright/test';
import { silentWave } from '../../../_fixtures/media/silentWave.mjs';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ viewport: { width: 390, height: 850 }, serviceWorkers: 'block' });

test('A device\'s magnifier opens the search for one pick there, while local audio persists', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const audio = silentWave(30);
  const playbackCommands = [];
  const loads = [];
  await page.context().route('**/*', route => (
    new URL(route.request().url()).origin === origin ? route.fallback() : route.abort()
  ));
  await page.addInitScript(() => localStorage.setItem('media-app.first-use-done', 'done'));
  await page.routeWebSocket('**/ws', socket => {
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
      return route.fulfill({ json: { devices: { fixture: { name: 'Fixture screen', type: 'shield-tv', content_control: { provider: 'fixture' } } } } });
    }
    if (path === '/api/v1/content/query/search/stream') return route.fulfill({
      contentType: 'text/event-stream', body: [
        { event: 'results', source: 'plex', items: [{ id: 'plex:7', title: 'The Paper Kite', source: 'plex', mediaType: 'video', itemType: 'leaf', metadata: { type: 'movie' } }] },
        { event: 'complete' },
      ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
    });
    if (/\/device\/fixture\/load/.test(path)) {
      loads.push(path);
      return route.fulfill({ json: { ok: true, dispatchId: 'fixture-dispatch' } });
    }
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
  const beforeFleet = await playbackTime();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Devices' }).click();
  await expect(page.getByTestId('fleet-peek-fixture')).toBeVisible();
  // The magnifier opens the one search for that device; Escape closes it and gives the magnifier back.
  const magnifier = page.getByRole('button', { name: 'Find something to play on Fixture screen' });
  const input = page.getByTestId('search-mode-input');
  await magnifier.press('Enter');
  await expect(input).toBeFocused();
  await expect(page.getByTestId('search-mode').getByTestId('search-pick-for')).toContainText('Fixture screen');
  await input.fill('fixture');
  await page.keyboard.press('Escape');
  await expect(input).toBeHidden();
  await expect(magnifier).toBeFocused();
  await expect(page).toHaveURL(/\/library\/devices(\?|$)/);
  await expect.poll(playbackTime).toBeGreaterThan(beforeFleet);

  // One pick goes to that device, and the page is back as it was.
  await magnifier.click();
  await input.fill('kite');
  await page.getByRole('button', { name: /^Play .*on Fixture screen/ }).first().click();
  await expect(input).toBeHidden();
  await expect(magnifier).toBeFocused();
  await expect(page.getByTestId('search-pick-for')).toHaveCount(0);
  await expect.poll(() => loads.length).toBe(1);
  expect(loads[0]).toContain('/device/fixture/load');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home-view')).toBeVisible();
  const afterBack = await playbackTime();
  expect(afterBack).toBeGreaterThan(0);
  await expect.poll(playbackTime).toBeGreaterThan(afterBack);
  expect(playbackCommands).toEqual([]);
});
