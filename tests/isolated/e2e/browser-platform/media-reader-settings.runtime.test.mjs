// What a reader sets or needs: letters twice as large, contrast, headings in order, and a name for every page.
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const LONG = 'The Long and Winding Account of the Lighthouse Keeper and Her Seven Sisters, Told by Themselves';
const rows = Array.from({ length: 9 }, (_, i) => ({ id: `plex:8${i}`, title: `Part ${i + 1}`, type: 'episode', itemType: 'leaf', duration: 1500, itemIndex: i + 1, watched: i < 4, metadata: { summary: 'What happens in it.' } }));

async function open(page, baseURL, url, { width = 1440, large = false } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, answerOrder: 'planned' });
  await page.route('**/api/v1/media/household/history**', (route) => route.fulfill({ json: { tz: 'UTC', degraded: false, sittings: [0, 1].map((n) => ({
    id: `s${n}`, deviceId: 'fleet:den-tv', kind: 'media', label: LONG, count: 6 * n + 1, startedAt: new Date(Date.now() - (n + 1) * 36e5).toISOString(), lastStartedAt: new Date(Date.now() - (n + 1) * 36e5).toISOString(),
    items: Array.from({ length: 6 * n + 1 }, (_, i) => ({ contentId: `plex:7${n}${i}`, title: `${LONG} ${i}`, type: n ? 'track' : 'movie', album: 'Sample album', startedAt: new Date(Date.now() - (n + 1) * 36e5 + i * 2e5).toISOString() })),
  })) } }));
  await page.route('**/api/v1/library/shelf/parts**', (route) => route.fulfill({ json: { shelf: { key: 'parts', title: 'Sample parts', kind: 'tv', from: [] }, panels: [], panel: null, items: rows, total: rows.length } }));
  await page.goto(url);
  if (large) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
}

for (const width of [360, 900, 1440]) test(`History at ${width} px with letters twice as large: no name is cut, and nothing is too wide`, async ({ page, baseURL }) => {
  await open(page, baseURL, '/library/history', { width, large: true });
  await page.getByTestId('history-sitting-1-toggle').click();
  await expect(page.locator('.history-item-name:visible').first()).toBeVisible();
  expect(await page.locator('.history-name:visible, .history-item-name:visible, .history-pane-title:visible').evaluateAll((els) => els
    .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2).map((el) => el.textContent))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
});

for (const width of [900, 1200, 1440, 1920]) test(`an item at ${width} px: beside the art while there is room, under it with letters twice as large`, async ({ page, baseURL }) => {
  await open(page, baseURL, '/library/item/plex:101', { width });
  const [art, act] = [page.locator('.detail-art'), page.locator('.detail-act')];
  await expect(act).toBeVisible();
  const boxes = async () => [await art.boundingBox(), await act.boundingBox()];
  let [a, b] = await boxes();
  expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await expect.poll(async () => { [a, b] = await boxes(); return Math.abs(b.x - a.x); }).toBeLessThanOrEqual(8);
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
});

test('facts on a row can be read, also seen already, under the pointer or stepped back', async ({ page, baseURL }) => {
  await open(page, baseURL, '/library/catalog/parts');
  const list = page.locator('.browse-row--item');
  await expect(list).toHaveCount(9);
  for (const at of [0, 7]) {
    await list.nth(at).hover();
    const low = await list.nth(at).evaluate((row) => {
      const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const read = (color) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); const d = paint.getImageData(0, 0, 1, 1).data; return [...d].map((v, i) => (i === 3 ? v / 255 : v)); };
      const over = (top, under, share) => under.map((v, i) => top[i] * share + v * (1 - share));
      const light = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const found = [];
      while (words.nextNode()) {
        const own = words.currentNode.parentElement;
        if (!words.currentNode.data.trim() || !own.getClientRects().length) continue;
        let ground = [0, 0, 0];
        let share = 1;
        const chain = [];
        for (let el = own; el; el = el.parentElement) chain.unshift(el);
        for (const el of chain) { const style = getComputedStyle(el); share *= Number(style.opacity); const back = read(style.backgroundColor); if (back[3]) ground = over(back, ground, back[3] * share); }
        const [dark, bright] = [light(over(read(getComputedStyle(own).color), ground, share)), light(ground)].sort((x, y) => x - y);
        const ratio = (bright + 0.05) / (dark + 0.05);
        if (ratio < 4.5) found.push(`${words.currentNode.data}: ${ratio.toFixed(2)}`);
      }
      return found;
    });
    expect(low).toEqual([]);
  }
});

for (const url of ['/library', '/library/catalog', '/library/catalog/plex', '/library/catalog/source/sources', '/library/catalog/parts', '/library/history', '/library/item/plex:101']) {
  test(`the headings of ${url} go down one level at a time`, async ({ page, baseURL }) => {
    await open(page, baseURL, url);
    await expect(page.locator('.media-canvas h1').first()).toBeVisible();
    await page.waitForTimeout(1500); // the rows and their headings
    const levels = await page.locator('.media-canvas :is(h1, h2, h3, h4)').evaluateAll((els) => els.map((el) => Number(el.tagName[1])));
    expect(levels[0]).toBe(1);
    levels.reduce((before, level) => { expect(level - before).toBeLessThanOrEqual(1); return level; });
  });
}

test('the window is named after its page, also after Back and a reload, and a change is said once', async ({ page, baseURL }) => {
  await open(page, baseURL, '/library/catalog');
  await expect(page).toHaveTitle('Catalog · Dayside Library');
  await expect(page.getByTestId('page-name')).toHaveText('');
  await page.goto('/library/catalog/parts');
  await expect(page).toHaveTitle('Sample parts · Dayside Library');
  await page.locator('.media-nav-rail').getByRole('button', { name: 'History' }).click();
  await expect(page).toHaveTitle('History · Dayside Library');
  await expect(page.getByTestId('page-name')).toHaveText('History');
  await page.goBack();
  await expect(page).toHaveTitle('Sample parts · Dayside Library');
  await expect(page.getByTestId('page-name')).toHaveText('Sample parts');
  await page.reload();
  await expect(page).toHaveTitle('Sample parts · Dayside Library');
});
