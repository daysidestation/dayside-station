// Every title in the Library opens its menu where it is drawn: a right-click, a press and hold, the menu key. The first
// test walks the pages and names each cover or row that does not, so a page that draws one some other way is found.
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const PAGES = ['/library', '/library/today/up-next', '/library/on-display', '/library/on-display/documentaries', '/library/on-display/shelf/comics',
  '/library/catalog/movies', '/library/favourites', '/library/item/komga:b69', '/library/history', '/library/devices', '/library/devices/den-tv'];
const DRAWN = '.art-frame, [data-testid^="detail-contents-row"], .cover__frame, .browse-row--item, .history-item, .home-tile, .played-earlier-row, .result-row';
// The page of an issue, with the issues beside it.
const ISSUE = {
  id: 'komga:b69', contentId: 'komga:b69', source: 'komga', type: 'issue', title: 'October 2026', format: 'readable_paged', mediaType: 'document', capabilities: ['readable'],
  terms: { kind: 'unknown', unit: 'issue', units: 'issues', collection: 'series', parent: 'series', ordinal: 'Issue 69', roles: {} },
  relations: { credits: [], tree: [{ role: 'parent', kind: 'series', id: 'komga:series:s1', title: 'Sample Monthly' }] }, metadata: { type: 'issue', contentFormat: 'readable_paged' },
};
const BESIDE = [67, 68, 69].map((n) => ({ id: `komga:b${n}`, title: `Issue ${n}`, type: 'issue' }));
const FOUND = [['x1', 'Rainy day', 'movie', 'leaf'], ['x2', 'Rain songs', 'album', 'container']]
  .map(([id, title, type, itemType]) => ({ id: `plex:${id}`, title, itemType, metadata: { type }, art: { url: null, shape: 'tall' } }));

const menu = (page) => page.getByTestId('title-menu-menu');
const entries = (page) => menu(page).getByRole('menuitem');
const cover = (page, name) => page.getByRole('button', { name, exact: true });

async function open(page, baseURL, width, address, more = {}) {
  await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true, ...more });
  await page.route('**/content/query/search/stream**', (route) => route.fulfill({ contentType: 'text/event-stream', body: [{ event: 'results', source: 'plex', items: FOUND, pending: [] }, { event: 'complete' }].map((said) => `data: ${JSON.stringify(said)}\n\n`).join('') }));
  await page.route('**/api/v1/info/komga/b69', (route) => route.fulfill({ json: ISSUE }));
  await page.route('**/api/v1/siblings/komga/b69', (route) => route.fulfill({ json: { items: BESIDE, referenceIndex: 2, pagination: { total: 69 } } }));
  const loads = [];
  // A start that is still under way.
  await page.route(/\/device\/[^/]+\/load/, (route) => { loads.push(decodeURIComponent(route.request().url())); });
  await page.goto(address);
  return loads;
}
async function choose(page, device) {
  await page.getByRole('button', { name: /Plays on/ }).click();
  await page.getByTestId(`dest-list-row-${device}`).click();
}
/** The covers and rows on the page whose right-click the browser would answer itself. */
const without = (page, drawn = DRAWN) => page.evaluate((selector) => [...document.querySelectorAll(selector)]
  .filter((element) => element.getClientRects().length && !element.closest('[role="menu"], [role="dialog"]') && !element.querySelector('.ds-skeleton'))
  .filter((element) => {
    const { left, top } = element.getBoundingClientRect();
    return element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left + 4, clientY: top + 4 }));
  }).map((element) => `${element.className}: ${(element.closest('li, button, .home-tile') ?? element).textContent.slice(0, 40)}`), drawn);

for (const width of [360, 1440]) {
  test(`no cover or row is without its menu, on any page at ${width}px`, async ({ page, baseURL }) => {
    test.setTimeout(150_000);
    for (const address of PAGES) {
      await open(page, baseURL, width, address, { playing: address.startsWith('/library/devices') });
      await expect.soft(page.locator(DRAWN).filter({ visible: true }).first(), address).toBeVisible();
      await page.waitForTimeout(1500);
      expect.soft(await without(page), address).toEqual([]);
      await expect.soft(menu(page), address).toBeVisible();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  test(`a result of the search has it too, and the search stays open under it at ${width}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, width, '/library/catalog');
    if (width < 768) await page.getByRole('button', { name: 'Search', exact: true }).click();
    const box = page.getByPlaceholder(/Search/).filter({ visible: true }).first();
    await box.click();
    await box.fill('rain');
    const row = page.getByText('Rainy day', { exact: true }).filter({ visible: true }).first();
    await row.click({ button: 'right' });
    await expect(menu(page)).toBeVisible();
    await expect(row).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(row).toBeVisible();
    await row.click({ button: 'right' });
    await page.getByTestId('title-menu-verb-playOn').click();
    await expect(page.getByRole('dialog', { name: /Rainy day/ })).toBeVisible();
  });

  test(`one press plays or reads on the chosen screen, without opening the page, at ${width}px`, async ({ page, baseURL }) => {
    const loads = await open(page, baseURL, width, '/library/on-display');
    await choose(page, 'den-tv');
    await cover(page, 'Sample 1 1').click({ button: 'right' });
    await expect(entries(page).nth(0)).toHaveText(/^Play on Den TV/);
    await expect(entries(page).nth(0)).toContainText('Not reporting');
    await expect(entries(page).nth(1)).toHaveText('Play here');
    await expect(entries(page).nth(2)).toHaveText('Play on…');
    await expect(entries(page).last()).toHaveText(/^More/);
    await entries(page).nth(0).click();
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(() => loads).toHaveLength(1);
    expect(loads[0]).toContain('plex:911');
    await expect(page.getByTestId('media-shell')).toContainText(/(Starting|Waking|Sending|Playing).*Den TV/);
    await expect(page).toHaveURL(/\/library\/on-display$/);

    await cover(page, 'Sample 2 1, Issue 1').click({ button: 'right' });
    await expect(entries(page).nth(0)).toHaveText(/^Read on Den TV/);
    // The other screens are named, so that each is one press.
    await expect(entries(page).nth(1)).toHaveText(/^Read on (?!Den TV)/);
    await expect(menu(page).getByRole('menuitem', { name: 'Another screen…' })).toBeVisible();
    await menu(page).getByRole('menuitem', { name: 'Read here' }).click();
    await expect(page).toHaveURL(/\/library\/read\//);
  });
}

test('the menu key and Shift+F10 open it on the focused title, and the focus comes back', async ({ page, baseURL }) => {
  await open(page, baseURL, 1440, '/library/on-display');
  const title = cover(page, 'Sample 1 2');
  for (const key of ['ContextMenu', 'Shift+F10']) {
    await title.focus();
    await page.keyboard.press(key);
    await expect(menu(page)).toContainText('Sample 1 2');
    await expect(entries(page).first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(title).toBeFocused();
  }
  await title.click({ button: 'right', modifiers: ['Shift'] });
  await expect(menu(page)).toHaveCount(0);
  await title.click();
  await expect(page).toHaveURL(/\/library\/item\//);
});

test('at the edge of the window the whole menu is inside it, also with More open', async ({ page, baseURL }) => {
  await open(page, baseURL, 1440, '/library/on-display');
  const box = await cover(page, 'Sample 1 6').boundingBox();
  await page.mouse.click(box.x + box.width - 4, 880, { button: 'right' });
  if (!await menu(page).count()) await page.mouse.click(box.x + box.width - 4, box.y + box.height - 4, { button: 'right' });
  await entries(page).last().click();
  await expect(menu(page).getByRole('menuitem', { name: 'Open in a new window' })).toBeVisible();
  const at = await menu(page).boundingBox();
  expect(at.x).toBeGreaterThanOrEqual(0);
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.x + at.width).toBeLessThanOrEqual(1440);
  expect(at.y + at.height).toBeLessThanOrEqual(900);
});

test.describe('on touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 780 } });
  test('a press and hold opens it and not the page; a tap opens the page', async ({ page, baseURL }) => {
    await open(page, baseURL, 360, '/library/on-display');
    const title = cover(page, 'Sample 1 1');
    const box = await title.boundingBox();
    const finger = await page.context().newCDPSession(page);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(box.x + 40), y: Math.round(box.y + 60) }] });
    await expect(menu(page)).toBeVisible();
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400);
    await expect(menu(page)).toBeVisible();
    await expect(page).toHaveURL(/\/library\/on-display$/);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await title.tap();
    await expect(page).toHaveURL(/\/library\/item\//);
  });
});
