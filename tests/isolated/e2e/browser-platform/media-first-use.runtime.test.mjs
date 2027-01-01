// Asking a new browser for its name: a line of its own that covers nothing, and an answer that leaves the page as it was.
import { expect, test } from '@playwright/test';
import { judgeOverflow } from './library-capture/judgements.mjs';
import { measureTopBar } from './library-capture/pageProbes.mjs';
import { LONG_DEVICE_NAME, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const SIZES = [['phone', { width: 360, height: 780 }], ['tablet', { width: 820, height: 1000 }], ['desktop', { width: 1440, height: 900 }]];

async function open(page, baseURL, size, conditions = {}) {
  await page.setViewportSize(size);
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: true, playing: false, ...conditions });
  await page.goto('/media');
  await expect(page.getByTestId('home-view').getByText('The Paper Kite', { exact: true }).first()).toBeVisible();
}

for (const [name, size] of SIZES) {
  for (const signedIn of [true, false]) {
    test(`pressing Not now does not remount the Library on a ${name}, signed ${signedIn ? 'in' : 'out'}`, async ({ page, baseURL }) => {
      await open(page, baseURL, size, { signedIn });
      let documents = 0;
      page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) documents += 1; });
      // The page's own elements: a remount of the app, of Today or of the scope tabs would replace them.
      await page.evaluate(() => {
        window.__kept = ['media-shell', 'media-dock', 'home-view', 'home-carry-on-region'].map((id) => document.querySelector(`[data-testid="${id}"]`));
        window.__blank = 0;
        new MutationObserver(() => { if (!document.querySelector('[data-testid="home-view"]')) window.__blank += 1; })
          .observe(document.body, { childList: true, subtree: true });
      });
      await page.getByTestId('first-use-skip').click();
      await expect(page.getByTestId('first-use-card')).toHaveCount(0);
      await page.waitForTimeout(3000);
      expect(await page.evaluate(() => ({ kept: window.__kept.map((element) => !!element?.isConnected), blank: window.__blank })))
        .toEqual({ kept: [true, true, true, true], blank: 0 });
      expect(documents).toBe(0);
    });
  }
}

for (const [name, size, place] of [['phone', SIZES[0][1], 'main'], ['large phone', { width: 390, height: 844 }, 'main'], ['tablet', SIZES[1][1], 'main'],
  ['narrow desktop', { width: 1110, height: 900 }, 'main'], ['desktop', SIZES[2][1], 'header']]) {
  test(`the line that asks for a name covers nothing on a ${name}`, async ({ page, baseURL }) => {
    await open(page, baseURL, size, { longNames: true });
    const line = page.getByTestId('first-use-card');
    await expect(page.getByRole('button', { name: 'Name this device' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const found = await line.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const boxes = [...element.parentElement.children].filter((child) => child !== element).map((child) => child.getBoundingClientRect()).filter(({ width, height }) => width && height);
      return {
        header: !!element.closest('[data-testid="media-dock"]'), right: box.right, position: getComputedStyle(element).position,
        over: boxes.filter((other) => other.left < box.right - 1 && box.left < other.right - 1 && other.top < box.bottom - 1 && box.top < other.bottom - 1).length,
        buttons: [...element.querySelectorAll('button')].map((button) => button.getBoundingClientRect()).filter(({ width, height }) => width < 43.5 || height < 43.5).length,
      };
    });
    expect(found).toMatchObject({ header: place === 'header', position: 'static', over: 0, buttons: 0 });
    expect(found.right).toBeLessThanOrEqual(size.width);
    expect((await page.evaluate(measureTopBar)).flatMap((pair) => judgeOverflow(pair).failures)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    if (process.env.LOADING_SHOTS) await page.screenshot({ path: `${process.env.LOADING_SHOTS}/first-use-${size.width}.png` });
    await page.getByRole('button', { name: 'Name this device' }).click();
    await expect(page.getByRole('dialog', { name: 'Name this device' }).getByRole('textbox', { name: 'Device name' })).toHaveValue(/\S/);
    if (process.env.LOADING_SHOTS) await page.screenshot({ path: `${process.env.LOADING_SHOTS}/first-use-form-${size.width}.png` });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(line).toBeVisible();
  });
}

for (const width of [1100, 1150, 1200, 1250, 1300, 1360, 1440]) {
  test(`with a film playing, asking for a name leaves the header its words at ${width}px, and the whole name of the device can be read`, async ({ page, baseURL }) => {
    await open(page, baseURL, { width, height: 900 }, { playing: true, longNames: true, states: { 'hall-tablet': { state: 'idle' } } });
    await expect(page.getByTestId('house-indicator')).toContainText('The Remarkably Long');
    await expect(page.getByRole('button', { name: 'Name this device' })).toBeVisible();
    const chip = page.getByTestId('search-destination-chip');
    const text = chip.locator('.media-destination-control-text');
    await expect(chip).toHaveAttribute('title', `Plays on ${LONG_DEVICE_NAME}`);
    // Names of a usual length stand whole; what is on keeps room for words of its title.
    const room = await text.evaluate((element) => {
      const name = element.querySelector('.media-destination-control-name');
      const long = name.textContent;
      const cut = ['Living Room TV', 'Upstairs Playroom Tablet'].filter((usual) => {
        name.textContent = usual;
        return element.scrollWidth > element.clientWidth;
      });
      name.textContent = long;
      return { cut, house: document.querySelector('[data-testid="house-indicator"]').clientWidth };
    });
    expect(room.cut).toEqual([]);
    expect(room.house).toBeGreaterThan(140);
    await chip.click();
    const row = page.getByTestId('dest-list-row-hall-tablet').locator('.media-dest-list-row-name');
    await expect(row).toHaveText(LONG_DEVICE_NAME);
    expect(await row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  });
}

for (const [name, size] of SIZES) {
  test(`the line that asks for a name moves nothing on a ${name}`, async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      window.__moves = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__moves.push(...entry.sources.map(({ node }) => String(node?.className)));
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await open(page, baseURL, size);
    const line = page.getByTestId('first-use-card');
    await expect(line).toBeAttached();
    const before = await line.boundingBox();
    await expect(line).not.toHaveAttribute('data-waiting');
    await page.waitForTimeout(300);
    expect(await line.boundingBox()).toEqual(before);
    // The sections find their heights as they fill; the header, the line and the page's title above them stay.
    expect((await page.evaluate(() => window.__moves)).filter((moved) => /home-title|media-first-use|media-dock|media-search/.test(moved))).toEqual([]);
  });
}

test('a browser a program drives is not asked', async ({ page, baseURL }) => {
  await open(page, baseURL, SIZES[0][1], { firstUseCard: false });
  await expect(page.getByTestId('first-use-card')).toHaveCount(0);
});
