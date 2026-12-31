// On display: shelves of covers of one size in full rows, on tabs that stay in place, at a
// phone's, a tablet's and a computer's width.
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const SIZES = [[360, 780], [900, 1100], [1440, 900]];
const view = (page) => page.getByTestId('displays-view');
const tab = (page, name) => page.getByRole('tab', { name });
const canvas = (page) => page.getByTestId('media-canvas');

async function open(page, baseURL, [width, height], address = '/library/on-display') {
  await page.setViewportSize({ width, height });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true });
  await page.goto(address);
}
const shelves = (page) => page.locator('section.display-shelf');

/** Every row of covers on the page: its own width, its covers' boxes, and how each picture is fitted. */
const rows = (page) => page.locator('.cover-row').evaluateAll((all) => all.map((row) => {
  const boxes = [...row.querySelectorAll('.cover__frame')].map((frame) => frame.getBoundingClientRect());
  const { left, right } = row.getBoundingClientRect();
  return {
    count: boxes.length, short: right - boxes.at(-1).right, starts: boxes[0].left - left,
    boxes: [...new Set(boxes.map(({ width, height, top }) => [width, height, top].map(Math.round).join()))],
    fits: [...new Set([...row.querySelectorAll('img')].map((img) => getComputedStyle(img).objectFit))],
  };
}));

for (const size of SIZES) {
  test(`the covers of a row have one box, which their pictures fill, and the row is full at ${size[0]}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, size);
    await expect(shelves(page)).toHaveCount(5);
    await expect(page.locator('.cover__frame[data-picture="loaded"]').first()).toBeVisible();
    for (const row of await rows(page)) {
      expect(row.boxes).toHaveLength(1);
      expect(row.starts).toBeCloseTo(0, 0);
      expect(row.short).toBeGreaterThanOrEqual(0);
      expect(row.short).toBeLessThan(2);
      expect(row.fits.filter((fit) => fit !== 'cover')).toEqual([]);
    }
    expect(await canvas(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });

  test(`the page keeps its size when the answer and the pictures come at ${size[0]}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, size);
    await expect(shelves(page)).toHaveCount(5);
    await page.addInitScript(() => {
      window.moved = [];
      // The browser now and then reports a box that is where it was.
      const differs = ({ previousRect: a, currentRect: b }) => ['x', 'y', 'width', 'height'].some((side) => Math.abs(a[side] - b[side]) >= 0.5);
      new PerformanceObserver((list) => window.moved.push(...list.getEntries().filter(({ hadRecentInput }) => !hadRecentInput)
        .flatMap(({ value, sources }) => sources.filter((source) => source.node?.closest?.('.displays-view') && differs(source)).map(({ node }) => `${node.className} ${value.toFixed(3)}`))))
        .observe({ type: 'layout-shift', buffered: true });
    });
    // The second visit knows the covers of the first.
    const answer = Promise.withResolvers();
    await page.route('**/api/v1/media/displays**', async (route) => { await answer.promise; await route.fallback(); });
    await page.reload();
    await expect(page.locator('.display-shelves[aria-hidden]')).toBeVisible();
    const waiting = await page.locator('.display-shelves').evaluate((el) => el.getBoundingClientRect().height);
    // The letters move by a hair when their font comes late. Here only the answer and the pictures count.
    await page.evaluate(async () => { await document.fonts.ready; await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }); window.moved = []; });
    answer.resolve();
    await expect(shelves(page)).toHaveCount(5);
    await expect(page.locator('.cover__frame[data-picture="loaded"]').first()).toBeVisible();
    expect(await page.locator('.display-shelves').evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(waiting, 0);
    expect(await page.evaluate(() => window.moved)).toEqual([]);
  });

  test(`the tabs stay at the top, the open one in sight, at ${size[0]}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, size, '/library/on-display/documentaries');
    await expect(tab(page, 'Documentaries')).toHaveAttribute('aria-selected', 'true');
    const inRow = () => page.getByTestId('display-tabs').evaluate((row) => {
      const box = row.getBoundingClientRect();
      const { left, right } = row.querySelector('[aria-selected="true"]').getBoundingClientRect();
      return left >= box.left - 1 && right <= box.right + 1;
    });
    await expect.poll(inRow).toBe(true);
    await expect(shelves(page)).toHaveCount(1);
    await tab(page, 'Highlights').click();
    await expect(shelves(page)).toHaveCount(5);
    await expect.poll(inRow).toBe(true);
    await canvas(page).evaluate((el) => { el.scrollTop = 500; });
    const top = await canvas(page).evaluate((el) => el.getBoundingClientRect().top);
    await expect.poll(async () => Math.round((await page.locator('.display-head').boundingBox()).y - top)).toBe(0);
  });
}

test('a switch adds no step: Back leaves the page; an opened shelf comes back to its tab and its place', async ({ page, baseURL }) => {
  await open(page, baseURL, [360, 560], '/library');
  await page.getByTestId('app-tab-display').click();
  await expect(shelves(page)).toHaveCount(5);
  const steps = await page.evaluate(() => history.length);
  await tab(page, 'Films').click();
  await expect(page).toHaveURL(/\/library\/on-display\/films/);
  await tab(page, 'Kids').click();
  await expect(page.getByTestId('display-shelf-comics')).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(steps);
  await canvas(page).evaluate((el) => { el.scrollTop = 120; });
  await page.getByTestId('display-shelf-winter').getByRole('heading').getByRole('button').click();
  await expect(page.getByTestId('display-view')).toBeVisible();
  await expect(page.getByTestId('display-back')).toHaveText('Kids');
  await page.goBack();
  await expect(tab(page, 'Kids')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => canvas(page).evaluate((el) => Math.round(el.scrollTop))).toBe(120);
  await page.goBack();
  await expect(page.getByTestId('home-view')).toBeVisible();
  await page.getByTestId('app-tab-display').click();
  await expect(tab(page, 'Kids')).toHaveAttribute('aria-selected', 'true');
});

test('the arrow keys move through the tabs', async ({ page, baseURL }) => {
  await open(page, baseURL, SIZES[2]);
  await expect(shelves(page)).toHaveCount(5);
  await tab(page, 'Highlights').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'Christmas')).toBeFocused();
  await expect(tab(page, 'Christmas')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(tab(page, 'Documentaries')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('display-shelf-talks')).toBeVisible();
});

test('only the pictures near the screen are read', async ({ page, baseURL }) => {
  await open(page, baseURL, SIZES[0]);
  await expect(shelves(page)).toHaveCount(5);
  await expect(page.locator('.cover__frame[data-picture="loaded"]').first()).toBeVisible();
  const last = page.getByTestId('display-shelf-talks');
  expect(await last.locator('img').count()).toBe(0);
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator('img').first()).toBeVisible();
});

test('a cover opens the title and plays nothing', async ({ page, baseURL }) => {
  const asked = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await open(page, baseURL, SIZES[0]);
  await page.getByTestId('display-shelf-winter').getByRole('button', { name: 'Sample 1 1', exact: true }).click();
  await expect(page).toHaveURL(/\/library\/item\//);
  expect(asked.filter((path) => /^\/api\/.*\/(play|queue|load)\b/.test(path))).toEqual([]);
});

for (const size of SIZES) {
  test(`an opened shelf holds every title, sixty at a time, at ${size[0]}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, size, '/library/on-display/shelf/comics');
    await expect(page.getByRole('heading', { level: 1, name: 'Comics' })).toBeVisible();
    await expect(page.getByText('Everything in the chosen lists. Changes every Monday. 150 titles.')).toBeVisible();
    await expect.poll(async () => {
      await canvas(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
      return page.locator('.cover').count();
    }, { timeout: 15000 }).toBe(150);
    await expect(page.getByTestId('display-more')).toHaveCount(0);
    for (const { short } of (await rows(page)).slice(0, -1)) expect(short).toBeLessThan(2);
  });
}

test('with nothing on display the page says so and the menu has no entry', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false });
  await page.goto('/library/on-display');
  await expect(view(page).getByTestId('displays-empty')).toBeVisible();
  await expect(page.getByTestId('app-tab-display')).toHaveCount(0);
});
