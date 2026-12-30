import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { feedToken, signIn } from './feed-session.fixture.mjs';
import { silentWave } from '../../../_fixtures/media/silentWave.mjs';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 850 } });

const item = {
  id: 'youtube:fixture', title: 'Inline playback fixture', source: 'youtube',
  contentType: 'youtube', meta: { videoId: 'fixture', playable: true }, image: '/icon-192.png', published: '2026-07-01T12:00:00Z',
};
const song = {
  id: 'plex:42', contentId: 'plex:42', title: 'Persistent audio fixture', type: 'track',
  source: 'plex', image: '/icon-192.png', meta: { playable: true, duration: 16 },
};

async function installPlaybackFixture(page, items = [item]) {
  page.on('pageerror', error => console.error(error.message));
  const clip = silentWave(16);
  let socket;
  await page.routeWebSocket('**/ws', connection => { socket = connection; });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/device/config')) return route.fulfill({ json: {
      devices: { fixture: { name: 'Fixture screen', fleet: true, content_control: { type: 'websocket' } } },
    } });
    if (isShellRead(path)) return route.fulfill({ json: shellAnswer(path) });
    if (path.endsWith('/scroll/sessions')) return route.fulfill({ json: { items, sessionId: 'fixture', hasMore: false } });
    if (path.endsWith('/reader/feeds')) return route.fulfill({ json: [] });
    if (path.endsWith('/reader/stream') || path.endsWith('/feed/search')) return route.fulfill({ json: { items: [item], exhausted: true } });
    if (decodeURIComponent(path).endsWith('/play/plex:42')) return route.fulfill({ json: {
      ...song, format: 'audio', mediaType: 'audio', duration: 16, mediaUrl: '/fixture-persistent.wav',
    } });
    if (decodeURIComponent(path).endsWith('/play/youtube:fixture')) return route.fulfill({ json: {
      ...item, contentId: item.id, contentTimeline: { rendererStartSeconds: 0, contentStartSeconds: 0 },
      format: 'video', mediaType: 'video', duration: 15, mediaUrl: '/fixture-inline.webm',
    } });
    return route.fulfill({ json: {} });
  });
  await page.route('**/fixture-inline.webm', route => route.fulfill({
    path: fileURLToPath(new URL('../../../_fixtures/media/video/content-filter-preview.webm', import.meta.url)),
    contentType: 'video/webm',
  }));
  await page.route('**/fixture-persistent.wav', route => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
    if (!range) return route.fulfill({ contentType: 'audio/wav', body: clip });
    const first = Number(range[1]);
    const last = range[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
    return route.fulfill({
      status: 206,
      contentType: 'audio/wav',
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${first}-${last}/${clip.length}` },
      body: clip.subarray(first, last + 1),
    });
  });
  return snapshot => socket.send(JSON.stringify({
    topic: 'device-state:fixture', deviceId: 'fixture', ts: new Date().toISOString(), snapshot,
  }));
}

test('Feed inline playback holds its progress display while the same decoder keeps playing', async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureVisibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => window.fixtureVisibility });
  });
  await installPlaybackFixture(page);
  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: `Open: ${item.title}` }).click();
  await page.getByRole('button', { name: 'Play video', exact: true }).click();
  const player = page.locator('.feed-video-host');
  const decoder = await player.locator('video').elementHandle();
  const clock = () => decoder.evaluate(video => video.isConnected && !video.paused ? video.currentTime : -1);
  const progress = page.locator('.feed-mini-bar-progress-fill');
  const width = () => progress.evaluate(bar => Number.parseFloat(bar.style.width));
  await expect.poll(clock).toBeGreaterThan(0.2);
  await expect.poll(width).toBeGreaterThan(0);

  const frozen = await progress.evaluate(bar => {
    window.fixtureVisibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    return Number.parseFloat(bar.style.width);
  });
  const hiddenStart = await clock();
  await expect.poll(clock).toBeGreaterThan(hiddenStart + 0.5);
  expect(await width()).toBe(frozen);

  await page.evaluate(() => {
    window.fixtureVisibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(width).toBeGreaterThan(frozen + 0.5);
  await expect.poll(clock).toBeGreaterThan(hiddenStart + 0.5);
});

async function startPersistentAudio(page) {
  await installPlaybackFixture(page, [song, item]);
  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: /^Play / }).first().click();
  return page.waitForFunction(() => [...document.querySelectorAll('audio,video')].find(media =>
    media.currentSrc.endsWith('/fixture-persistent.wav') && !media.paused && media.currentTime > 0));
}

test('Feed Scroll parks the original audio and transfers controls when a different article plays inline', async ({ page }) => {
  const original = await startPersistentAudio(page);
  const mini = page.getByRole('button', { name: /Open player/ });
  await expect(mini).toBeVisible();
  await page.getByRole('button', { name: `Open: ${item.title}` }).click();
  await page.getByRole('button', { name: 'Play video', exact: true }).click();
  const inline = page.locator('.feed-video-host video');
  await expect.poll(() => inline.evaluate(video => video.currentTime)).toBeGreaterThan(0.2);

  await expect.poll(() => original.evaluate(audio => audio.isConnected)).toBe(false);
  await expect(mini).toBeVisible();
  await expect(inline).toBeVisible();
});

test('Feed Reader preempts persistent audio and keeps the same player when collapsed', async ({ page }) => {
  const token = feedToken('reader-fixture');
  await signIn(page, 'reader-fixture');
  const original = await startPersistentAudio(page);
  const mini = page.getByRole('button', { name: /Open player/ });
  await expect(mini).toBeVisible();
  const readerRequest = page.waitForRequest(request =>
    new URL(request.url()).pathname.endsWith('/feed/search') && request.headers().authorization === `Bearer ${token}`);
  await page.getByRole('link', { name: 'Reader', exact: true }).click();
  await readerRequest;
  const row = page.locator('.article-row-header').filter({ hasText: item.title });
  await row.click();
  const inline = page.locator('.feed-video-host video');
  await expect.poll(() => inline.evaluate(video => video.currentTime)).toBeGreaterThan(0.2);
  await expect.poll(() => original.evaluate(audio => audio.isConnected)).toBe(false);
  await expect(page.locator('.reader-video .feed-mini-bar')).toHaveCount(1);
  await expect(page.locator('.feed-mini-bar')).toHaveCount(1);
  await expect(page.locator('.reader-video .feed-mini-bar-thumb')).toHaveCount(0);
  const decoder = await inline.elementHandle();
  await mini.click();
  await expect(page.locator('.feed-player-sheet video')).toBeVisible();
  await page.getByRole('button', { name: 'Close player' }).click();
  await expect(inline).toBeVisible();

  await row.click();
  await expect(inline).toHaveCount(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(mini).toBeVisible();
  await expect.poll(() => decoder.evaluate(el => el.isConnected && !el.paused)).toBe(true);
});

test('Reader retries a failed lookup, then switches publications without restarting the old clip', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await signIn(page);
  await installPlaybackFixture(page);
  const articles = ['fixture', 'second'].map(id => ({
    content: '<img src="https://images.example/poster.jpg"><p>Video description</p>',
    id: 'reader:' + id, title: 'Report ' + id, feedTitle: 'Publication ' + id, feedId: id,
    source: 'freshrss', meta: { youtubeId: id }, state: { isRead: true },
    link: 'https://www.youtube.com/watch?v=' + id,
  }));
  await page.route('**/reader/stream?**', route => route.fulfill({ json: { items: articles, exhausted: true } }));
  const attempts = [];
  await page.route('**/play/**', route => {
    const contentId = decodeURIComponent(new URL(route.request().url()).pathname.split('/play/').pop());
    attempts.push(contentId);
    if (attempts.length === 1) return route.fulfill({ status: 404, json: { error: 'Video unavailable' } });
    return route.fulfill({ json: { contentId, title: contentId, format: 'video', mediaType: 'video',
      duration: 15, mediaUrl: '/fixture-inline.webm?' + contentId } });
  });
  await page.route('**/fixture-inline.webm?*', route => route.fulfill({
    path: fileURLToPath(new URL('../../../_fixtures/media/video/content-filter-preview.webm', import.meta.url)),
    contentType: 'video/webm',
  }));
  await page.goto('/feed/reader?feeds=feed%2F1%2Cfeed%2F2');
  const row = id => page.locator('.article-row').filter({ hasText: 'Report ' + id });
  await row('fixture').locator('.article-row-header').click();
  await expect(row('fixture').getByRole('link', { name: /Open on YouTube/ })).toHaveAttribute('href', articles[0].link);
  await row('fixture').getByRole('button', { name: 'Retry video' }).click();
  const playing = id => row(id).locator('video').evaluate((video, expected) => !video.paused && video.currentTime > 0 && video.currentSrc.includes(expected), id);
  await expect.poll(() => playing('fixture')).toBe(true);
  await row('fixture').getByRole('button', { name: 'Pause', exact: true }).click();
  await row('fixture').getByRole('slider', { name: 'Playback position' }).press('ArrowRight');
  await row('fixture').getByRole('button', { name: 'Play', exact: true }).click();
  await row('second').locator('.article-row-header').click();
  await expect.poll(() => playing('second')).toBe(true);
  await expect(row('fixture').locator('video')).toHaveCount(0);
  await expect(row('fixture').locator('img[src="https://images.example/poster.jpg"]')).toHaveCount(1);
  await expect(row('fixture').getByRole('button', { name: 'Play video' }).locator('img')).toHaveCount(1);
  await expect(row('fixture')).toContainText('Video description');
  await expect(page.locator('.feed-mini-bar')).toHaveCount(1);
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(attempts).toEqual(['youtube:fixture', 'youtube:fixture', 'youtube:second']);
  expect(errors).toEqual([]);
});

test('card, sheet and collapsed bar retain a single playing video', async ({ page }) => {
  await installPlaybackFixture(page);
  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: `Play ${item.title}` }).click();
  const player = await page.locator('.feed-card__media video').elementHandle();
  const clock = () => player.evaluate(el => el.isConnected && !el.paused ? el.currentTime : -1);
  await expect.poll(clock).toBeGreaterThan(.2);
  const before = await clock();
  await page.getByRole('button', { name: /Open player/ }).click();
  await expect(page.locator('.feed-player-sheet video')).toBeVisible();
  await page.getByTestId('np-play-on').click();
  await expect(page.getByTestId('picker-device-fixture')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Close player' }).click();
  await expect(page.locator('.feed-card__media video')).toBeVisible();
  await expect.poll(clock).toBeGreaterThan(before);
  await expect(page.locator('iframe')).toHaveCount(0);
});

for (const media of [item, song]) {
  test(`cast ${media.id} directly to a second browser without local playback`, async ({ page, browser, baseURL }) => {
    const report = await installPlaybackFixture(page, [media]);
    const receiver = await browser.newPage({ baseURL, serviceWorkers: 'block' });
    try {
      await installPlaybackFixture(receiver);
      await page.route('**/device/fixture/load?*', route => route.fulfill({ json: { ok: true } }));
      await page.goto('/feed/scroll');
      await page.getByTestId(`cast-button-${media.id}`).click();
      const sent = page.waitForRequest('**/device/fixture/load?*');
      await page.getByTestId('picker-device-fixture').click();
      const params = new URL((await sent).url()).searchParams;
      expect(params.get('play')).toBe(media.id);
      expect(JSON.parse(params.get('itemAction')).item.contentId).toBe(media.id);
      await receiver.goto(`/library?play=${encodeURIComponent(params.get('play'))}`);
      const playing = await receiver.waitForFunction(() => [...document.querySelectorAll('audio,video')]
        .find(el => !el.paused && el.currentTime > 0));
      const position = await playing.evaluate(el => el.currentTime);
      const currentItem = { contentId: media.id, title: media.title, duration: 15, format: media === item ? 'video' : 'audio' };
      report({ sessionId: 'fixture-receiver', state: 'playing', currentItem, position,
        queue: { items: [{ ...currentItem, queueItemId: 'entry' }], currentIndex: 0, upNextCount: 0 },
        config: { shuffle: false, repeat: 'off' }, meta: { ownerId: 'fixture', updatedAt: new Date().toISOString() } });
      await expect(page.locator('.embedded-remote-title')).toContainText(media.title);
      await expect(page.getByTestId('np-toggle')).toBeVisible();
      await expect(page.locator('.feed-mini-bar, .feed-video-host video')).toHaveCount(0);
    } finally {
      await receiver.close();
    }
  });
}

test('fling preserves the current position and stops here only after receiver confirmation', async ({ page }) => {
  const report = await installPlaybackFixture(page);
  const attempts = [];
  await page.route('**/device/fixture/load', route => {
    attempts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: attempts.length > 1 } });
  });
  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: `Play ${item.title}` }).click();
  const video = await page.locator('.feed-video-host video').elementHandle();
  const clock = () => video.evaluate(el => el.isConnected && !el.paused ? el.currentTime : -1);
  await expect.poll(clock).toBeGreaterThan(1.7);
  await page.getByTestId('fling-button').click();
  await page.getByTestId('fling-start-current').click();
  await page.getByTestId('fling-target-fixture').click();
  await expect(page.getByTestId('fling-error')).toBeVisible();
  const before = await clock();
  expect(before).toBeGreaterThan(1.5);
  await page.getByTestId('fling-target-fixture').click();
  await expect.poll(() => attempts.length).toBe(2);
  const { snapshot } = attempts[1];
  expect(snapshot.currentItem.contentId).toBe(item.id);
  expect(snapshot.position).toBeGreaterThan(1.5);
  await expect.poll(clock).toBeGreaterThan(before);
  report({ ...snapshot, state: 'playing', sessionId: 'adopted',
    meta: { ownerId: 'fixture', updatedAt: new Date().toISOString() } });
  await expect(page.locator('.feed-mini-bar')).toHaveCount(0);
  await expect(page.locator('.embedded-remote-title')).toContainText(item.title);
  await expect.poll(clock).toBe(-1);
});

test('a failed video request offers a retry through the proxy without an iframe', async ({ page }) => {
  await installPlaybackFixture(page);
  let failed = false;
  await page.route('**/play/**', route => {
    if (failed) return route.fallback();
    failed = true;
    return route.fulfill({ status: 404, json: { error: 'Video unavailable' } });
  });
  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: `Play ${item.title}` }).click();
  const retry = page.getByRole('button', { name: /retry|try again/i }).first();
  await expect(retry).toBeVisible({ timeout: 10000 });
  await expect(page.locator('iframe')).toHaveCount(0);
  await retry.click();
  await expect.poll(() => page.locator('.feed-video-host video').evaluate(el => el.currentTime)).toBeGreaterThan(0);
});
