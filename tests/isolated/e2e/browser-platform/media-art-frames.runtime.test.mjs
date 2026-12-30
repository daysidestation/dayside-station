// Covers shown together share one frame, and no cover is cropped: measured on
// the page, at the narrowest phone and on a desk.
import { expect, test } from '@playwright/test';
import { CASES, SQUARE_AMONG_POSTERS, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const QUIET = { signedIn: true, firstUseCard: false, playing: false };

async function open(page, baseURL, width, url) {
  await page.setViewportSize({ width, height: 860 });
  await serveHousehold(page, new URL(baseURL).origin, QUIET);
  const asked = [];
  page.on('request', (request) => { if (request.url().includes('/fixture-art/')) asked.push(request.url()); });
  await page.goto(url);
  return asked;
}

/** Each frame in a set of covers: its size, and where the words beside it start. */
const measure = (set, text) => set.evaluate((element, selector) => [...element.querySelectorAll('.art-frame')].map((frame) => {
  const box = frame.getBoundingClientRect();
  const img = frame.querySelector('img');
  const row = frame.closest('li, .home-tile');
  return {
    width: Math.round(box.width), height: Math.round(box.height), left: Math.round(box.left),
    text: Math.round(row.querySelector(selector).getBoundingClientRect().left),
    fit: img ? getComputedStyle(img).objectFit : null,
    loaded: img ? img.complete && img.naturalWidth > 0 : null,
  };
}), text);
const distinct = (rows, key) => [...new Set(rows.map((row) => row[key]))];

for (const width of [360, 1440]) {
  test(`one square cover among four posters: one frame, one text edge at ${width}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, width, '/media?view=peek&deviceId=den-tv');
    const list = page.locator('.played-earlier-list');
    // Until the device has answered, the page does not know which layout it has.
    await expect(page.getByTestId('peek-status')).toBeVisible();
    await expect(list.locator('.art-frame')).toHaveCount(SQUARE_AMONG_POSTERS.length);
    const before = await measure(list, '.played-earlier-text');
    await list.locator('img').last().scrollIntoViewIfNeeded();
    await expect.poll(async () => (await measure(list, '.played-earlier-text')).every((row) => row.loaded)).toBe(true);
    const rows = await measure(list, '.played-earlier-text');
    await expect(list).toHaveAttribute('data-art-mix', 'mixed');
    for (const key of ['width', 'height', 'left', 'text']) expect(distinct(rows, key), key).toHaveLength(1);
    expect(rows[0].width).toBe(rows[0].height);
    expect(distinct(rows, 'fit')).toEqual(['contain']);
    // The box had its final size before its picture came.
    expect(before.map(({ width: w, height: h }) => [w, h])).toEqual(rows.map(({ width: w, height: h }) => [w, h]));
  });

  test(`a section opened whole keeps its rows on one edge at ${width}px, and asks for each picture once`, async ({ page, baseURL }) => {
    const asked = await open(page, baseURL, width, '/media?view=home-section&section=carry-on');
    const rows = page.locator('.home-grid-rows');
    await expect(rows).toHaveAttribute('data-art-mix', 'mixed');
    await rows.locator('img').last().scrollIntoViewIfNeeded();
    await expect.poll(async () => (await measure(rows, '.home-tile-body')).every((row) => row.loaded !== false)).toBe(true);
    const measured = await measure(rows, '.home-tile-body');
    for (const key of ['width', 'height', 'text']) expect(distinct(measured, key), key).toHaveLength(1);
    // The lead stands apart, in its own shape.
    const lead = await page.locator('.home-grid-lead .art-frame').boundingBox();
    expect(lead.width / lead.height).toBeCloseTo(2 / 3, 1);
    if (width === 1440) await expect(rows.locator('canvas[data-art-backdrop]').first()).toBeAttached();
    expect(asked.filter((url, at) => asked.indexOf(url) !== at)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

  test(`a paused video's own poster stands whole behind it at ${width}px`, async ({ page, baseURL }) => {
    const [film] = CASES;
    await page.addInitScript((item) => localStorage.setItem('media-app.session', JSON.stringify({
      schemaVersion: 1, sessionId: 's1', updatedAt: new Date().toISOString(), wasPlayingOnUnload: false,
      snapshot: {
        sessionId: 's1', state: 'paused', position: 60, currentItem: item,
        queue: { items: [item], currentIndex: 0, upNextCount: 0 },
        config: { shuffle: false, repeat: 'off', shader: null, volume: 0, playbackRate: 1 },
        meta: { ownerId: 'x', updatedAt: new Date().toISOString() },
      },
    })), { queueItemId: 'q1', contentId: film.contentId, title: film.title, format: 'video', type: film.type, thumbnail: film.thumbnail, art: film.art, duration: film.duration, priority: 'queue' });
    await open(page, baseURL, width, '/media?view=nowPlaying');
    const host = page.getByTestId('now-playing-host');
    await expect(host).toHaveCSS('background-image', /fixture-art/);
    await expect(host).toHaveCSS('background-size', 'contain');
    await expect(host).toHaveCSS('background-repeat', 'no-repeat');
  });
}
