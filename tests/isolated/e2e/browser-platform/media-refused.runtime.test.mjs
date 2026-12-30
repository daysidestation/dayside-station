// A read or a search the server refuses is not one that failed: 401 offers Sign in, 403 says so, and
// neither offers Retry. The search goes through the browser's own EventSource, which hides the status.
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });
const STREAM = '**/api/v1/content/query/search/stream**';

async function open(page, baseURL, width, path = '/library') {
  await page.setViewportSize({ width, height: 800 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: false, firstUseCard: false, playing: false });
  return () => page.goto(path);
}

for (const width of [360, 1440]) {
  for (const [status, words] of [[401, 'Sign in to see search results'], [403, 'This account can’t see search results']]) {
    test(`${width}px: a search refused with ${status} says so`, async ({ page, baseURL }) => {
      const go = await open(page, baseURL, width);
      let asked = 0;
      await page.route(STREAM, (route) => { asked += 1; return route.fulfill({ status, json: { error: 'refused' } }); });
      await go();
      await expect(page.getByTestId('home-view')).toBeVisible();
      const phone = width < 600;
      if (phone) await page.getByTestId('app-tab-search').click();
      const box = phone ? page.getByTestId('search-mode-input') : page.getByTestId('media-search-bar').locator('input');
      await box.click();
      await box.fill('harbor');
      const line = page.getByTestId(phone ? 'search-mode-stream-error' : 'stream-global-error');
      await expect(line).toContainText(words);
      await expect(line.getByRole('button')).toHaveText(status === 401 ? ['Sign in'] : []);
      const before = asked;
      await page.waitForTimeout(1500);
      expect(asked).toBe(before);
      if (status === 401) {
        await line.getByRole('button', { name: 'Sign in' }).click();
        const dialog = page.getByRole('dialog', { name: 'Sign in' });
        await expect(dialog).toBeVisible();
        // On top of the search it was asked from.
        const { x, y, width: w } = await dialog.boundingBox();
        expect(await dialog.evaluate((node, at) => node.contains(document.elementFromPoint(...at)), [x + w / 2, y + 12])).toBe(true);
      }
    });
  }

  test(`${width}px: an item refused with 403 has its words in the page's own room, and no Retry`, async ({ page, baseURL }) => {
    const go = await open(page, baseURL, width, '/media?view=detail&contentId=plex%3A123');
    await page.route('**/api/v1/info/plex/123**', (route) => route.fulfill({ status: 403, json: { error: 'refused' } }));
    await go();
    const said = page.getByRole('region', { name: 'Item details' }).getByRole('alert');
    await expect(said).toHaveText('This account can’t see this item');
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
