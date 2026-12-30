import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

// A shelf of films as large as a real one: a grid of covers, close together, that stays quick to scroll.
const TOTAL = 3656;
const svg = (w, h) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#365"/></svg>`);
const poster = svg(200, 300);
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const letterOf = (i) => LETTERS[Math.floor((i / TOTAL) * LETTERS.length)];
const film = (i, id = `plex:${1000 + i}`) => ({
  id, title: `${letterOf(i) === '#' ? 1 : letterOf(i)} sample film with a name of some length ${i}`, type: 'movie', itemType: 'leaf', year: 1950 + (i % 70),
  duration: 5400, thumbnail: poster, art: { url: poster, shape: 'tall' },
});
const shelf = { shelf: { key: 'movies', title: 'Movies', kind: 'film', from: ['plex:6'] }, panels: [{ key: 'all', title: 'All', count: TOTAL }, { key: 'genres', title: 'Genres', count: 20 }], panel: 'all' };

const answer = ({ pathname, searchParams }) => {
  if (pathname.endsWith('/library/shelf/movies')) {
    const skip = Number(searchParams.get('skip')) || 0;
    const take = Math.min(200, Number(searchParams.get('take')) || 50);
    return { ...shelf, items: Array.from({ length: Math.min(take, TOTAL - skip) }, (_, i) => film(skip + i)), total: TOTAL };
  }
  if (pathname.endsWith('/api/v1/library')) return { groups: [{ title: 'Watch', shelves: [{ ...shelf.shelf, count: TOTAL }] }] };
  if (pathname.includes('firstCharacter')) return { items: LETTERS.map((title) => ({ id: `plex:letter/${title}`, title, itemType: 'container' })), total: LETTERS.length };
  if (pathname.includes('recentlyAdded')) return { items: Array.from({ length: 14 }, (_, i) => film(i, `plex:9${i}`)), total: 14 };
  return undefined;
};
const open = (page, width) => openHeld(page, { name: 'shelf-grid', width, url: '/library/catalog/movies', answer });
const covers = (page) => page.locator('.browse-list--covers .browse-row--item');

/** How many covers stand whole in the window with their names, and how many across. */
const inSight = (page) => page.evaluate(() => {
  const under = document.querySelector('.media-canvas').getBoundingClientRect().bottom;
  const boxes = [...document.querySelectorAll('.browse-list--covers .browse-row--item')].map((el) => el.getBoundingClientRect()).filter((box) => box.height > 0);
  const across = boxes.filter((box) => Math.abs(box.top - boxes[0].top) < 1);
  return { whole: boxes.filter((box) => box.bottom <= under).length, across: across.length, wide: across[0].width };
});

test('at 1440 sixteen films are in sight at once', async ({ page }) => {
  await open(page, 1440);
  await expect(covers(page).first()).toBeVisible();
  const { whole, across } = await inSight(page);
  expect(whole).toBeGreaterThanOrEqual(16);
  expect(across).toBe(8);
});

for (const width of [360, 390]) {
  test(`at ${width} three stand across, and nothing is wider than the page`, async ({ page }) => {
    await open(page, width);
    await expect(covers(page).first()).toBeVisible();
    const { across, wide } = await inSight(page);
    expect(across).toBe(3);
    expect(wide).toBeGreaterThan(95);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('every row of the grid is as tall, also where rows are not drawn in full', async ({ page }) => {
  await open(page, 1440);
  const all = page.locator('.browse-all [data-row-at]');
  await expect(all.first()).toBeVisible();
  const canvas = page.locator('.media-canvas');
  for (let turn = 0; turn < 12; turn += 1) {
    await canvas.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(150);
  }
  expect(await all.count()).toBeGreaterThan(400);
  const { heights, drawn } = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.browse-all [data-row-at]')];
    return { heights: [...new Set(rows.map((el) => Math.round(el.getBoundingClientRect().height)))], drawn: rows.filter((el) => el.querySelector('button')).length };
  });
  expect(heights).toHaveLength(1);
  expect(drawn).toBeLessThan(200);
  // Back at the top the first rows are drawn again, and the letter being read is marked.
  await canvas.evaluate((el) => { el.scrollTop = 0; });
  await expect(all.first().locator('button').first()).toBeVisible();
  await expect(page.getByTestId('browse-letter-link-#')).toHaveAttribute('aria-current', 'true');
});

test('a keyboard or a remote control sees what it stands on: ▶ and ⋮ show with focus', async ({ page }) => {
  await open(page, 1440);
  const row = page.locator('.browse-all [data-row-at="0"]');
  await row.locator('.result-row-main').focus();
  await expect(row.locator('.media-result-actions')).toHaveCSS('opacity', '1');
  await page.keyboard.press('Tab');
  await expect(row.locator('.result-play-icon')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row.locator('[data-testid^="result-more-"]')).toBeFocused();
  await expect(row.locator('.media-result-actions')).toHaveCSS('opacity', '1');
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true });
  const seen = (mark) => mark.evaluate((el) => {
    const { width, height } = el.getBoundingClientRect();
    for (let at = el; at; at = at.parentElement) if (getComputedStyle(at).opacity === '0') return false;
    return width > 0 && height > 0;
  });

  test('each cover has its ⋮, whose first entry plays', async ({ page }) => {
    await open(page, 360);
    const more = page.locator('.browse-all [data-row-at="0"] [data-testid^="result-more-"]');
    await more.scrollIntoViewIfNeeded();
    expect(await seen(more)).toBe(true);
    const { width, height } = await more.boundingBox();
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(40);
    await more.click();
    await expect(page.getByRole('menuitem').first()).toContainText('Play');
  });

  test('the ⋮ of a line in a list shows when a key stands on it', async ({ page }) => {
    await openHeld(page, { name: 'shelf-list', width: 360, url: '/library/catalog/plex/playlists', answer: ({ pathname }) => (pathname.includes('/list/plex/playlists')
      ? { items: Array.from({ length: 9 }, (_, i) => ({ id: `plex:${60 + i}`, title: `Sample mix ${i}`, type: 'playlist', itemType: 'container', childCount: 9, thumbnail: poster, art: { url: poster, shape: 'square' } })), total: 9 } : undefined) });
    const more = page.getByTestId('result-more-plex:60');
    await expect(page.getByTestId('browse-row-plex:60')).toBeVisible();
    expect(await seen(more)).toBe(false);
    await page.getByTestId('browse-open-plex:60').focus();
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    expect(await seen(more)).toBe(true);
  });
});
