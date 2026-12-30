import { test, expect } from '@playwright/test';
import { openRowMenuAll } from './lib/search.mjs';
import { oneShelf } from './lib/catalog.mjs';

test.use({ viewport: { width: 1280, height: 800 }, trace: 'retain-on-failure', actionTimeout: 10000 });
test.setTimeout(60000);

for (const entrypoint of ['Details', 'More → Open detail']) {
  test(`Browse ${entrypoint} preserves exact path, scroll, and triggering leaf on browser Back`, async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.clear(); } catch {} });
    // Browse rows fall into two columns on a wide screen (2026-11-27), so the
    // target sits far enough down to need a scroll.
    const items = Array.from({ length: 48 }, (_, index) => ({
      id: `demo:e${index + 1}`, title: `Episode ${index + 1}`,
      itemType: 'item', type: 'episode', index: index + 1,
    }));
    await oneShelf(page, 'demo:season-2');
    await page.route('**/api/v1/list/**', route => route.fulfill({ json: { items, total: items.length } }));
    await page.route('**/api/v1/info/**', route => route.fulfill({ json: items[39] }));

    await page.goto('/library');
    await page.getByTestId('app-nav-catalog').click();
    await page.getByTestId('catalog-shelf-sample').click();
    await expect(page.locator('.browse-crumb--current')).toHaveText('Sample shelf');
    // A leaf row's tap opens its info view; its ⋯ menu keeps Open detail
    // behind More (four verbs lead).
    const action = page.getByTestId(entrypoint === 'Details' ? 'browse-open-demo:e40' : 'result-more-demo:e40');
    await action.scrollIntoViewIfNeeded();
    const canvas = page.getByTestId('media-canvas');
    const before = await canvas.evaluate(node => node.scrollTop);
    expect(before).toBeGreaterThan(0);
    if (entrypoint === 'Details') await action.click();
    else {
      await openRowMenuAll(page, 'demo:e40');
      await page.getByRole('menuitem', { name: 'Open detail' }).click();
    }
    await expect(page.getByTestId('detail-view').getByRole('heading')).toHaveText('Episode 40');
    await expect(page).toHaveURL(/\/library\/item\//);

    await page.goBack();

    await expect(page).toHaveURL(/\/library\/catalog\/demo\/season-2/);
    await expect(page.locator('.browse-crumb--current')).toHaveText('Sample shelf');
    await expect(page.getByTestId('browse-open-demo:e40')).toBeFocused();
    await expect.poll(() => canvas.evaluate(node => node.scrollTop)).toBe(before);
  });
}
