// Covers shown together share one frame, and every picture fills it: measured on
// the page, at the narrowest phone and on a desk.
import { expect, test } from '@playwright/test';
import { CASES, SQUARE_AMONG_POSTERS, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const QUIET = { signedIn: true, firstUseCard: false, playing: false };

async function open(page, baseURL, width, url, more = {}) {
  await page.setViewportSize({ width, height: 860 });
  await serveHousehold(page, new URL(baseURL).origin, { ...QUIET, ...more });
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
    await open(page, baseURL, width, '/library/devices/den-tv');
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
    expect(distinct(rows, 'fit')).toEqual(['cover']);
    // The box had its final size before its picture came.
    expect(before.map(({ width: w, height: h }) => [w, h])).toEqual(rows.map(({ width: w, height: h }) => [w, h]));
  });

  test(`a section opened whole keeps its rows on one edge at ${width}px, and asks for each picture once`, async ({ page, baseURL }) => {
    const asked = await open(page, baseURL, width, '/library/today/up-next');
    const rows = page.locator('.home-grid-rows');
    await expect(rows).toHaveAttribute('data-art-mix', 'mixed');
    await rows.locator('img').last().scrollIntoViewIfNeeded();
    await expect.poll(async () => (await measure(rows, '.home-tile-body')).every((row) => row.loaded !== false)).toBe(true);
    const measured = await measure(rows, '.home-tile-body');
    for (const key of ['width', 'height', 'text']) expect(distinct(measured, key), key).toHaveLength(1);
    // The lead stands apart, in its own shape.
    const lead = await page.locator('.home-grid-lead .art-frame').boundingBox();
    expect(lead.width / lead.height).toBeCloseTo(2 / 3, 1);
    expect(distinct(measured.filter((row) => row.fit), 'fit')).toEqual(['cover']);
    await expect(rows.locator('canvas')).toHaveCount(0);
    expect(asked.filter((url, at) => asked.indexOf(url) !== at)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

  test(`a paused video's own poster fills the place behind it at ${width}px`, async ({ page, baseURL }) => {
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
    await open(page, baseURL, width, '/library/devices/here');
    const host = page.getByTestId('now-playing-host');
    await expect(host).toHaveCSS('background-image', /fixture-art/);
    await expect(host).toHaveCSS('background-size', 'cover');
    await expect(host).toHaveCSS('background-repeat', 'no-repeat');
  });

  test(`in every kind of list the covers have one box and their pictures fill it at ${width}px`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const SETS = '[data-art-mix], .cover-row', PICTURES = '.art-frame:not([data-art-alone]) > img, .cover__frame > img';
    for (const url of ['/library', '/library/today/up-next', '/library/devices/den-tv', '/library/history', '/library/catalog/movies', '/library/on-display', '/library/on-display/documentaries', '/library/on-display/shelf/comics']) {
      await open(page, baseURL, width, url, { onDisplay: true });
      await expect(page.locator(SETS).locator(PICTURES).first(), url).toBeAttached();
      const sets = await page.evaluate(([set, picture]) => [...document.querySelectorAll(set)].map((element) => [...element.querySelectorAll(picture)]
        .filter((img) => img.closest(set) === element).map((img) => {
          const [box, frame] = [img, img.parentElement].map((each) => each.getBoundingClientRect());
          return { fit: getComputedStyle(img).objectFit, off: Math.max(...['left', 'top', 'right', 'bottom'].map((side) => Math.abs(box[side] - frame[side]))), size: `${Math.round(frame.width)}x${Math.round(frame.height)}` };
        })).filter((covers) => covers.length), [SETS, PICTURES]);
      expect(sets.length, url).toBeGreaterThan(0);
      for (const covers of sets) {
        expect(distinct(covers, 'fit'), url).toEqual(['cover']);
        expect(distinct(covers, 'size'), url).toHaveLength(1);
        expect(Math.max(...covers.map(({ off }) => off)), url).toBeLessThan(1);
      }
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}
