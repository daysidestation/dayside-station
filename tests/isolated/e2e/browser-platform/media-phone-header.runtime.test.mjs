// The Library's header, first on a phone: one row of brand, where it plays and the
// gear, 57 px or less, whatever the device is called and whatever is playing. Then the wider widths,
// where the search box shares the row.
import { expect, test } from '@playwright/test';
import { judgeOverflow, judgePhoneHeader } from './library-capture/judgements.mjs';
import { measurePhoneHeader, measureTopBar } from './library-capture/pageProbes.mjs';
import { LONG_DEVICE_NAME, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const IDLE = { signedIn: true, firstUseCard: false, playing: false };
const LONG = { ...IDLE, playing: true, longNames: true };
const destination = (page) => page.getByTestId('search-destination-chip');

async function open(page, baseURL, size, conditions = IDLE, { largeText = false } = {}) {
  await page.setViewportSize(size);
  await serveHousehold(page, new URL(baseURL).origin, conditions);
  await page.goto('/library');
  await expect(page.getByTestId('home-view')).toBeVisible();
  if (largeText) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  if (conditions.longNames) await expect(destination(page)).toContainText(LONG_DEVICE_NAME);
  if (conditions.playing && size.width < 768) await expect(page.getByTestId('app-tab-devices')).toHaveAccessibleName(/^Devices \(1 playing\)$/);
}
const overflowing = async (page) => (await page.evaluate(measureTopBar)).flatMap((pair) => judgeOverflow(pair).failures.map((failure) => failure.name));

for (const width of [360, 390]) {
  const phone = { width, height: 780 };
  const cases = [['with nothing on', IDLE], ['with a film playing', { ...IDLE, playing: true }], ['with a long title playing and a long device name', LONG]];
  for (const [name, conditions] of cases) {
    test(`the header is one row at ${width}px ${name}`, async ({ page, baseURL }) => {
      await open(page, baseURL, phone, conditions);
      expect(judgePhoneHeader(await page.evaluate(measurePhoneHeader))).toEqual({ ok: true, height: 57, failures: [] });
      expect(await overflowing(page)).toEqual([]);
      const brand = await page.getByTestId('media-dock').locator('.ds-wordmark').boundingBox();
      expect((await destination(page).boundingBox()).x - (brand.x + brand.width), 'space beside the brand').toBeGreaterThanOrEqual(8);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await expect(destination(page)).toHaveAccessibleName(conditions.longNames
        ? `Plays on ${LONG_DEVICE_NAME} · Not reporting. Change where things play` : 'Plays on This browser. Change where things play');
    });
  }

  test(`large text keeps the header one row at ${width}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, phone, LONG, { largeText: true });
    const { failures } = judgePhoneHeader(await page.evaluate(measurePhoneHeader));
    // It may be taller; it may not be two rows, or lose a control.
    expect(failures.filter((failure) => failure.code !== 'too-tall')).toEqual([]);
    expect(await overflowing(page)).toEqual([]);
    // Room for at least a short word of the name, on one line.
    const name = destination(page).locator('.media-destination-control-name');
    expect(await name.evaluate((element) => element.clientWidth)).toBeGreaterThan(80);
    expect(await name.evaluate((element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight))).toBeLessThan(1.5);
    // The bottom bar grows with its words: nothing in it reaches past its edges.
    expect(await page.getByTestId('app-tabbar').evaluate((bar) => {
      const { top, bottom } = bar.getBoundingClientRect();
      return [...bar.querySelectorAll('svg, .media-nav-label')].filter((element) => {
        const box = element.getBoundingClientRect();
        return box.top < top || box.bottom > bottom;
      }).length;
    })).toBe(0);
  });
}

test('six buttons stand side by side at 360px, each at least 44px, their words on one line', async ({ page, baseURL }) => {
  await open(page, baseURL, { width: 360, height: 780 }, { ...IDLE, playing: true, onDisplay: true });
  const bar = page.getByTestId('app-tabbar');
  await expect(bar.getByRole('button')).toHaveText(['Today', 'On display', 'Catalog', /^Devices/, 'History', 'Search']);
  const measure = () => bar.evaluate((nav) => [...nav.querySelectorAll('button')].map((button) => {
    const label = button.querySelector('.media-nav-label');
    const words = document.createRange();
    words.selectNodeContents(label.firstChild);
    const { left, right, width, height } = button.getBoundingClientRect();
    const text = words.getBoundingClientRect();
    return { width, height, inside: text.left >= left && text.right <= right, lines: words.getClientRects().length };
  }));
  for (const text of ['100%', '200%']) {
    await page.addStyleTag({ content: `html { font-size: ${text} !important; }` });
    const buttons = await measure();
    expect(buttons.filter(({ width, height, inside, lines }) => width < 44 || height < 44 || !inside || lines !== 1)).toEqual([]);
  }
});

test('the destination list opens inside a 360px screen', async ({ page, baseURL }) => {
  await open(page, baseURL, { width: 360, height: 780 });
  const inside = async (locator) => {
    const box = await locator.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y + box.height).toBeLessThanOrEqual(780);
    return box;
  };
  await destination(page).click();
  await inside(page.getByTestId('dest-list'));
  await page.getByTestId('dest-list-row-local').click();
  await expect(destination(page)).toBeFocused();
});

test('back from an item that search opened, the phone returns to its search', async ({ page, baseURL }) => {
  await open(page, baseURL, { width: 360, height: 780 });
  await page.route('**/api/v1/content/query/search/stream**', (route) => route.fulfill({
    contentType: 'text/event-stream',
    body: [{ event: 'results', source: 'plex', items: [{ id: 'plex:101', source: 'plex', title: 'The Paper Kite', itemType: 'leaf', metadata: { type: 'movie' } }], pending: [] }, { event: 'complete' }]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
  }));
  const searchButton = page.getByTestId('app-tab-search');
  await searchButton.click();
  const box = page.getByRole('searchbox', { name: 'Search the library' });
  await box.fill('kite');
  await page.getByTestId('search-mode-result-plex:101').getByText('The Paper Kite').click();
  await expect(page.getByTestId('detail-view')).toBeVisible();
  await expect(box).toBeHidden();
  await page.goBack();
  await expect(box).toHaveValue('kite');
  await page.getByRole('button', { name: 'Close search' }).click();
  await expect(searchButton).toBeFocused();
});

test('sixty seconds without the house, nothing in the header or the bottom bar looks live', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.clock.install();
  await serveHousehold(page, new URL(baseURL).origin, { ...IDLE, playing: true, inUse: true, dropSocket: true });
  await page.goto('/library');
  const devices = page.getByTestId('app-tab-devices');
  // The house goes away about a second after the film is heard of.
  await expect.poll(() => devices.innerText(), { intervals: [50] }).toContain('1 playing, 1 in use');
  // It says so only after its grace time, which is most of an ordinary wait.
  await expect(page.getByTestId('media-reconnecting')).toBeVisible({ timeout: 15_000 });
  await page.clock.fastForward(60_000);
  await expect(devices).toHaveAccessibleName('Devices (what is on is not known)');
  await expect(page.getByTestId('app-tab-devices-mark')).toHaveAttribute('data-state', 'unknown');
  for (const width of [820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId('house-indicator')).toHaveAccessibleName('What is on is not known');
    await expect(page.getByTestId('house-indicator').locator('.media-house-dot--unknown')).toBeVisible();
    expect(await overflowing(page)).toEqual([]);
  }
});

for (const width of [770, 780, 820, 900]) {
  test(`a tablet's search box stays inside the header at ${width}px while a film plays`, async ({ page, baseURL }) => {
    await open(page, baseURL, { width, height: 900 }, LONG);
    await expect(page.getByTestId('house-indicator')).toBeVisible();
    expect(await overflowing(page)).toEqual([]);
    expect(await page.locator('.media-search-input-wrap').evaluate((element) => element.clientWidth)).toBeGreaterThan(150);
    // A title cut to a few letters says nothing: without room for one, how many are on.
    const words = page.getByTestId('house-indicator').locator(width < 900 ? '.media-house-short' : '.media-house-long');
    await expect(words).toBeVisible();
    if (width < 900) {
      await expect(words).toHaveText('1 on');
      expect(await words.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    } else expect(await words.evaluate((element) => element.clientWidth)).toBeGreaterThan(120);
    await expect(page.getByTestId('house-indicator')).toHaveAccessibleName(/^The Remarkably Long/);
  });
}

test('a device name of a usual length is whole at every width from 1500 to 770px while a film plays', async ({ page, baseURL }) => {
  await open(page, baseURL, { width: 1500, height: 900 }, LONG);
  await expect(page.getByTestId('house-indicator')).toBeVisible();
  const cut = [];
  for (let width = 1500; width >= 770; width -= 10) {
    await page.setViewportSize({ width, height: 900 });
    cut.push(...await destination(page).locator('.media-destination-control-text').evaluate((element, at) => {
      const name = element.querySelector('.media-destination-control-name');
      const long = name.textContent;
      const short = ['This browser', 'Living Room TV'].filter((usual) => {
        name.textContent = usual;
        return element.scrollWidth > element.clientWidth;
      });
      name.textContent = long;
      return short.map((usual) => `${usual} at ${at}px`);
    }, width));
  }
  expect(cut).toEqual([]);
});

for (const width of [770, 900, 1440]) {
  test(`large text at ${width}px keeps every control of the header on the page, and the rail's words in the rail`, async ({ page, baseURL }) => {
    await open(page, baseURL, { width, height: 900 }, LONG, { largeText: true });
    expect(await overflowing(page)).toEqual([]);
    expect(await page.locator('.media-search-input-wrap').evaluate((element) => element.clientWidth)).toBeGreaterThan(150);
    for (const id of ['search-destination-chip', 'house-indicator', 'settings-menu-trigger']) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    // Room for a word in the box.
    const box = page.getByTestId('media-search-bar').locator('input');
    await box.fill('kite');
    expect(await box.evaluate((input) => input.clientWidth - parseFloat(getComputedStyle(input).paddingLeft) - parseFloat(getComputedStyle(input).paddingRight))).toBeGreaterThan(80);
    const rail = page.getByTestId('app-nav');
    expect(await rail.evaluate((nav) => [...nav.querySelectorAll('.media-nav-label')].every((label) => label.getBoundingClientRect().right <= nav.getBoundingClientRect().right))).toBe(true);
  });
}

test('the typeface of the wordmark is asked for with the Library, and by no other page', async ({ page, baseURL }) => {
  const asked = async (path) => {
    const page2 = await page.context().newPage();
    // The page as it is served, before any of its app runs.
    await page2.route('**/*', (route) => (route.request().resourceType() === 'document' ? route.continue() : route.abort()));
    await page2.goto(new URL(path, baseURL).href, { waitUntil: 'domcontentloaded' });
    const links = await page2.locator('link[rel="preload"][href*="gabarito"]').count();
    await page2.close();
    return links;
  };
  expect(await asked('/library')).toBe(1);
  expect(await asked('/library/devices')).toBe(1);
  for (const path of ['/', '/feed', '/libraryish']) expect(await asked(path), path).toBe(0);
});
