// The Devices page in a full house: it uses its width, nothing is cut that matters, and starting something moves no column.
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

const MIN = 60_000;
const idle = { state: 'idle' };
const FULL = {
  signedIn: true, firstUseCard: false, playing: false, longNames: true, everyDevice: true,
  states: { kitchen: idle, 'study-speaker': idle, 'gym-tv': idle, 'piano-tablet': idle, 'garage-screen': { ...idle, ageMs: 6 * MIN }, 'browser:laptop': { ...idle, ageMs: 2 * MIN }, 'browser:desk': { ...idle, ageMs: 40 * MIN } },
};
const PLAYING = {
  nothing: FULL,
  one: { ...FULL, playing: true },
  four: { ...FULL, playing: true, inUse: true, states: { ...FULL.states, kitchen: { state: 'paused', film: 3 }, 'study-speaker': { state: 'playing', film: 4 } } },
};

async function open(page, baseURL, width, conditions) {
  await page.setViewportSize({ width, height: width < 700 ? 780 : 900 });
  await serveHousehold(page, new URL(baseURL).origin, conditions);
  await page.goto('/library?view=fleet');
  await expect(page.getByTestId('fleet-card-den-tv')).toBeVisible();
  if (width >= 900) await expect(page.locator('[data-testid^="fleet-last-"]').first()).toBeVisible();
}

for (const width of [360, 900, 1200, 1288, 1440, 1920]) {
  test(`Devices at ${width} px: every device in reach, its words whole, across the whole page`, async ({ page, baseURL }) => {
    const left = {};
    for (const [name, conditions] of Object.entries(PLAYING)) {
      const visit = await page.context().newPage();
      await open(visit, baseURL, width, conditions);
      const seen = await visit.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        const page = box(document.querySelector('[data-testid="fleet-view"]'));
        const parts = [...document.querySelectorAll('.fleet-card, .fleet-row, .fleet-act, .fleet-find, .fleet-view .mantine-Button-root')];
        return {
          devices: document.querySelectorAll('[data-testid^="fleet-card-"]').length,
          outside: parts.filter((part) => box(part).right > page.right + 13 || box(part).left < page.left - 9).map((part) => part.textContent),
          // A long title gives way; what is said of the device and when it last played do not.
          cut: [...document.querySelectorAll('.fleet-status, .fleet-last > :last-child, .fleet-act')].filter((part) => part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0).map((part) => part.textContent),
          small: [...document.querySelectorAll('.fleet-find, .fleet-act')].filter((part) => box(part).height < 44).map((part) => part.textContent),
          rightmost: Math.max(...parts.map((part) => box(part).right)) / page.right,
          list: Math.round(box(document.querySelector('.fleet-all')).left),
          filled: document.querySelectorAll('.fleet-act--main').length,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(seen, name).toMatchObject({ devices: 14, outside: [], cut: [], small: [], overflow: 0 });
      expect(seen.rightmost, name).toBeGreaterThan(0.97);
      expect(seen.filled, name).toBe(width < 900 && name === 'nothing' ? 0 : 1);
      left[name] = seen.list;
      await visit.close();
    }
    expect(new Set(Object.values(left)).size).toBe(1);
  });
}

test('the page keeps its shape while it waits, and what is read later moves little', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    window.__shift = 0;
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__shift += entry.value; }).observe({ type: 'layout-shift', buffered: true });
  });
  await open(page, baseURL, 1440, PLAYING.one);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__shift)).toBeLessThan(0.1);
});

test('on a touch screen every device offers finding something to play on it', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await open(page, baseURL, 390, PLAYING.nothing);
  expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
  const finds = page.locator('.fleet-row .fleet-find');
  expect(await finds.count()).toBeGreaterThan(5);
  for (const find of await finds.all()) {
    await expect(find).toBeVisible();
    expect(await find.evaluate((element) => Number(getComputedStyle(element).opacity))).toBe(1);
  }
  await finds.first().tap();
  await expect(page.getByTestId('search-destination-once').first()).toBeVisible();
  await context.close();
});
