// The Catalog lists the household's shelves (`GET /api/v1/library`); a test finds one by what it is made of.
import { expect } from '@playwright/test';

/** The shelves of the household, as the server lists them. */
export async function shelvesOf(page) {
  const { groups } = await (await page.request.get('/api/v1/library')).json();
  return groups.flatMap(({ shelves }) => shelves);
}

/** From the Catalog, press the shelf that holds `source` (`plex:6`, the films) and see its page. */
export async function openShelfOf(page, source) {
  const shelf = (await shelvesOf(page)).find(({ from }) => from.includes(source));
  expect(shelf, `a shelf made of ${source}`).toBeTruthy();
  await page.getByTestId(`catalog-shelf-${shelf.key}`).click();
  await expect(page.getByTestId('browse-view')).toBeVisible({ timeout: 30000 });
}

/** A Catalog of one shelf that opens the list `opens`, for a test that answers `api/v1/list` itself. */
export const oneShelf = (page, opens) => page.route('**/api/v1/library', (route) => route.fulfill({
  json: { groups: [{ title: 'Watch', shelves: [{ key: 'sample', title: 'Sample shelf', kind: 'show', covers: [], from: [opens], opens }] }] },
}));
