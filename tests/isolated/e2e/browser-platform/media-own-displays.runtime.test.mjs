// "Only for me": a person's own displays beside the household's, at a phone's and a computer's width.
import { expect, test } from '@playwright/test';
import { bothServers } from '../../../../__app_modules/media/media-library/browser/browse/arrangeServer.fixture.mjs';
import { displaysAnswer } from './library-capture/displays.fixture.mjs';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const SIZES = [[360, 780], [1440, 900]];
const OWN_SHELF = { id: '~x', name: 'Own X', mine: true };
const sideways = (page) => page.getByTestId('media-canvas').evaluate((el) => el.scrollWidth - el.clientWidth);

/** The first tab as a signed-in person is told it: one of their own shelves last, and a tab of their own. */
function ownPage(search) {
  const [said] = displaysAnswer(null, search, { onDisplay: true });
  return { ...said, mayArrangeMine: true, tabs: [...said.tabs, { id: '~mine', name: 'Mine', mine: true }], displays: [...said.displays, { ...said.displays[0], ...OWN_SHELF }] };
}

async function open(page, baseURL, [width, height], address) {
  const server = bothServers();
  await page.setViewportSize({ width, height });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true });
  await page.route(/\/api\/v1\/media\/displays(\?|$)/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: ownPage(new URL(route.request().url()).search) }) : route.fallback()));
  await page.route(/\/api\/v1\/media\/((my-)?display-tabs|(my-)?displays\/|my-displays)/, async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    try {
      await route.fulfill({ json: await server.answer((decodeURIComponent(pathname) + search).slice(1), request.postDataJSON() ?? {}, request.method()) });
    } catch (error) {
      await route.fulfill({ status: error.status ?? 500, json: error.body ?? {} });
    }
  });
  await page.goto(address);
  return server;
}

for (const size of SIZES) {
  test(`Arrange shows both, and a new display only for them is saved as theirs, at ${size[0]}px`, async ({ page, baseURL }) => {
    const server = await open(page, baseURL, size, '/library/on-display/arrange/one');
    await expect(page.locator('.arrange-tab__name')).toHaveText(['One', 'Two', 'Three', 'Four', 'Mine']);
    await expect(page.getByRole('region', { name: 'Not on a tab now' })).toContainText('Own Z');
    expect(await sideways(page)).toBe(0);
    await page.getByRole('button', { name: 'Add a display' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add to One' });
    await sheet.getByLabel('For', { exact: true }).selectOption('Only for me');
    await sheet.getByLabel('New display').fill('Rainy');
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await sheet.getByRole('button', { name: 'Make it' }).click();
    await expect(page.getByText('Made Rainy')).toBeVisible();
    expect([server.mine.log.map(([, path]) => path), server.house.log]).toEqual([['my-displays'], []]);
  });

  test(`a shelf of their own stands last and says so, at ${size[0]}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, size, '/library/on-display');
    await expect(page.locator('section.display-shelf').last().locator('.display-shelf__head')).toContainText('Only for me');
    await expect(page.locator('.display-shelf__facts', { hasText: 'Only for me' })).toHaveCount(1);
    expect(await sideways(page)).toBe(0);
  });
}
