// Search answers come one source at a time, and a better one may belong above what is drawn. A row never
// moves under a finger, a pressed button, a wheel or an arrow key: the press opens the row that was there
// when it began. A mouse that only crosses the rows holds nothing.
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const film = (id, title, over = {}) => ({ id: `plex:${id}`, source: 'plex', title, type: 'movie', itemType: 'leaf', group: 'Movies', ...over });
const FIRST = [film(1, 'Harbor One'), film(2, 'Harbor Two'), film(3, 'Harbor Three')];
const LEAD = [film(7, 'Harbor'), film(8, 'Harbor Lights')];
const MANY = Array.from({ length: 12 }, (_, i) => film(i + 101, `Harbor ${i + 1}`));

async function open(page, baseURL, width, { first = FIRST } = {}) {
  await page.setViewportSize({ width, height: 800 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false });
  // A stream that answers when the test says so.
  await page.addInitScript(() => {
    const Real = window.EventSource;
    window.searchStreams = [];
    window.EventSource = function EventSource(url, options) {
      if (!String(url).includes('/content/query/search/stream')) return new Real(url, options);
      const stream = { url, readyState: 1, close() { this.readyState = 2; } };
      window.searchStreams.push(stream);
      return stream;
    };
  });
  await page.goto('/library');
  await expect(page.getByTestId('home-view')).toBeVisible();
  const phone = width < 600;
  if (phone) await page.getByTestId('app-tab-search').click();
  const box = phone ? page.getByTestId('search-mode-input') : page.getByTestId('media-search-bar').locator('input');
  await box.click();
  await box.fill('harbor');
  await expect.poll(() => page.evaluate(() => window.searchStreams.length)).toBeGreaterThan(0);
  const say = (...frames) => page.evaluate((list) => {
    const stream = window.searchStreams.at(-1);
    for (const frame of list) stream.onmessage?.({ data: JSON.stringify(frame) });
  }, frames);
  const row = (id) => page.getByTestId(phone ? `search-mode-result-plex:${id}` : `combobox-option-plex:${id}`);
  await say({ event: 'pending', sources: ['plex', 'abs'], top: true }, { event: 'results', source: 'plex', items: first, pending: ['abs'] });
  await expect(row(first[1].id.slice(5))).toBeVisible();
  const top = async (id) => Math.round((await row(id).boundingBox()).y);
  const late = async () => {
    await say({ event: 'top', items: LEAD, groups: ['Movies'] }, { event: 'results', source: 'abs', items: [film(9, 'Harbor', { source: 'abs', id: 'abs:9' })], pending: [] }, { event: 'complete' });
    await expect(row(7)).toBeVisible();
  };
  const opened = (id) => expect(page).toHaveURL(new RegExp(`plex(:|%3A)${id}(?!\\d)`));
  const middle = async (id) => { const b = await row(id).boundingBox(); return { x: b.x + b.width / 3, y: b.y + b.height / 2 }; };
  return { box, row, top, late, opened, middle };
}

test('mouse: a press that began on a row opens it, though a better answer came before the button was let go', async ({ page, baseURL }) => {
  const { top, late, opened, middle } = await open(page, baseURL, 1440);
  const before = await top(2);
  const { x, y } = await middle(2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await late();
  expect(await top(2)).toBe(before);
  await page.mouse.up();
  await opened(2);
});

test('mouse: a pointer that only crosses the rows holds nothing, so the better answer goes first', async ({ page, baseURL }) => {
  const { top, late, middle } = await open(page, baseURL, 1440);
  const { x, y } = await middle(3);
  await page.mouse.move(x, y);
  await late();
  expect(await top(7)).toBeLessThan(await top(1));
});

test('wheel: what comes later is in sight, right under the rows, with its heading', async ({ page, baseURL }) => {
  const { top, late, middle } = await open(page, baseURL, 1440, { first: MANY });
  await expect(page.getByTestId('combobox-show-all')).toBeVisible();
  const before = [await top(101), await top(108)];
  const { x, y } = await middle(102);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 1);
  await page.mouse.wheel(0, -1);
  await late();
  // Measured from the first row: the wheel itself may have scrolled the list.
  expect(await top(108) - await top(101)).toBe(before[1] - before[0]);
  const heading = (await page.getByText('More results', { exact: true }).boundingBox()).y;
  const all = (await page.getByTestId('combobox-show-all').boundingBox()).y;
  expect(heading).toBeGreaterThan(await top(108));
  expect(await top(7)).toBeGreaterThan(heading);
  expect(all).toBeGreaterThan(await top(7));
});

test('Enter opens the row the keys had reached', async ({ page, baseURL }) => {
  const { box, top, late, opened } = await open(page, baseURL, 1440);
  const before = await top(2);
  await box.press('ArrowDown');
  await box.press('ArrowDown');
  await late();
  expect(await top(2)).toBe(before);
  await box.press('Enter');
  await opened(2);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('a press that began on a row opens it, though a better answer came before the finger was lifted', async ({ page, baseURL, browserName }) => {
    test.skip(browserName !== 'chromium', 'A finger held down can only be sent through Chromium’s own tools.');
    const { top, late, opened, middle } = await open(page, baseURL, 390);
    const before = await top(2);
    const point = await middle(2);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await late();
    expect(await top(2)).toBe(before);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await opened(2);
  });

  test('untouched, the better answer goes first; a tap just after that opens nothing, the next one opens its row', async ({ page, baseURL }) => {
    const { row, top, late, opened, middle } = await open(page, baseURL, 390);
    // The tap comes with the rows' move: both in the page, so no slow run can part them.
    await row(1).evaluate((el) => {
      const list = el.closest('[data-testid="search-mode-results"]');
      new MutationObserver((_, seen) => {
        const first = list.querySelector('[data-testid="search-mode-result-plex:7"]');
        if (!first) return;
        seen.disconnect();
        first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
        first.click();
        window.tapped = true;
      }).observe(list, { childList: true, subtree: true });
    });
    await late();
    await expect.poll(() => page.evaluate(() => window.tapped)).toBe(true);
    expect(await top(7)).toBeLessThan(await top(1));
    await page.waitForTimeout(700);
    await expect(page.getByTestId('search-mode')).toBeVisible();
    const { x, y } = await middle(7);
    await page.touchscreen.tap(x, y);
    await opened(7);
  });
});
