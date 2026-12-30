// Arrange: tabs and displays put in order by pointer, keyboard and buttons, at a phone's,
// a tablet's and a computer's width.
import { expect, test } from '@playwright/test';
import { arrangeServer } from '../../../../__app_modules/media/media-library/browser/browse/arrangeServer.fixture.mjs';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const COMPUTER = [1440, 900];
const SIZES = [[360, 780], [900, 1100], COMPUTER];
const view = (page) => page.getByTestId('arrange-view');
const tabs = (page) => page.locator('.arrange-tab__name');
const standing = (page) => page.locator('.arrange-displays .arrange-display__name');
const drag = (page, name) => page.getByRole('button', { name: `Drag ${name} to another place` });

async function open(page, baseURL, [width, height], address = '/library/on-display/arrange/one') {
  const server = arrangeServer();
  await page.setViewportSize({ width, height });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true });
  await page.route(/\/api\/v1\/media\/(display-tabs|display-lines|film-libraries|displays\/[^/?]+)/, async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    try {
      await route.fulfill({ json: await server.answer((pathname + search).slice(1), request.postDataJSON() ?? {}, request.method()) });
    } catch (error) {
      await route.fulfill({ status: error.status ?? 500, json: error.body ?? {} });
    }
  });
  const found = [['rain', 'Rain', 'collection', 'container'], ['x1', 'Rainy day', 'movie', 'leaf']].map(([id, title, type, itemType]) => ({ id: `plex:${id}`, title, itemType, metadata: { type }, art: { url: null, shape: 'tall' } }));
  await page.route('**/content/query/search/stream**', (route) => route.fulfill({ contentType: 'text/event-stream', body: [{ event: 'results', source: 'plex', items: found, pending: [] }, { event: 'complete' }].map((said) => `data: ${JSON.stringify(said)}\n\n`).join('') }));
  await page.goto(address);
  return server;
}

for (const size of SIZES) {
  test(`fits, and every control can be hit, at ${size[0]}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, size);
    await expect(standing(page)).toHaveCount(3);
    expect(await page.getByTestId('media-canvas').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const small = await view(page).locator('button:not(.arrange-grip, .display-back), input:not([type=checkbox]), select').evaluateAll((all) => all
      .map((el) => [el.getAttribute('aria-label') ?? el.textContent, Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 36));
    expect(small).toEqual([]);
    await expect(drag(page, 'One')).toHaveCount(size[0] < 768 ? 0 : 1);
  });
}

for (const size of [SIZES[0], COMPUTER]) {
  test(`titles are added by name and by rule, by keyboard too, at ${size[0]}px`, async ({ page, baseURL }) => {
    const server = await open(page, baseURL, size, '/library/on-display/arrange/one/a');
    const sheet = page.getByRole('dialog', { name: 'Add titles to Display A' });
    const lines = page.locator('.arrange-lines > li');
    await page.getByRole('button', { name: 'Add titles from' }).click();
    await expect(sheet.getByRole('searchbox')).toBeFocused();
    await page.keyboard.type('rain');
    await expect(sheet.getByRole('listitem')).toHaveCount(2);
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(sheet.getByRole('button', { name: 'Search' })).toBeFocused();
    await expect(sheet.getByText('3 titles')).toBeVisible();
    await sheet.getByRole('button', { name: 'Add everything in it' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(lines).toHaveCount(2);
    await expect(page.getByText('Added Rain to Display A')).toBeVisible();

    await page.getByRole('button', { name: 'Add titles from' }).click();
    await sheet.getByRole('button', { name: /^Films by rule/ }).click();
    await expect(sheet.getByRole('status')).toHaveText('24 titles');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(lines).toHaveCount(3);
    await expect.poll(() => server.displays()[0].lines.map(({ line }) => line.type)).toEqual(['list', 'list', 'films']);
  });
}

test('a display and a tab are dragged with the pointer', async ({ page, baseURL }) => {
  const server = await open(page, baseURL, COMPUTER);
  const to = async (name, other) => {
    const [from, over] = [await drag(page, name).boundingBox(), await drag(page, other).boundingBox()];
    await page.mouse.move(from.x + 8, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, over.y + over.height / 2 + 6, { steps: 12 });
    await page.mouse.up();
  };
  await to('Display A', 'Display C');
  await expect(standing(page)).toHaveText(['Display B', 'Display C', 'Display A']);
  await expect.poll(() => server.tabs()[0].displays).toEqual(['b', 'c', 'a']);
  await to('Two', 'Three');
  await expect(tabs(page)).toHaveText(['One', 'Three', 'Two', 'Four']);
  await expect.poll(() => server.tabs().map(({ id }) => id)).toEqual(['one', 'three', 'two', 'four']);
});

test('a title is dragged, and the shelf above shows the new order', async ({ page, baseURL }) => {
  const server = await open(page, baseURL, COMPUTER);
  const settings = page.getByTestId('arrange-settings');
  const [from, over] = [await drag(page, 'Title a4').boundingBox(), await drag(page, 'Title a1').boundingBox()];
  await page.mouse.move(from.x + 8, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, over.y + over.height / 2 - 6, { steps: 12 });
  await page.mouse.up();
  await expect(settings.locator('.cover__title').first()).toHaveText('Title a4');
  await expect.poll(() => server.displays()[0].pins).toEqual(['plex:a4', 'plex:a1', 'plex:a2']);
  await page.getByLabel('Rows', { exact: true }).selectOption('Two');
  await expect(settings.locator('.cover-row')).toHaveCount(2);
});

test('on a phone a display is a page of its own, and Back is the list', async ({ page, baseURL }) => {
  await open(page, baseURL, [360, 780]);
  await page.getByRole('button', { name: /^Display B/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Display B' })).toBeVisible();
  await expect(page.getByTestId('arrange-back')).toHaveText('One');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Display B' })).toBeVisible();
  expect(await page.getByTestId('media-canvas').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.getByTestId('arrange-back').click();
  await expect(standing(page)).toHaveCount(3);
});

test('on a phone Back of a display opened by its address is the list with its tab open', async ({ page, baseURL }) => {
  await open(page, baseURL, [360, 780], '/library/on-display/shelf/b/arrange');
  await expect(page.getByTestId('arrange-back')).toHaveText('One');
  await page.getByTestId('arrange-back').click();
  await expect(standing(page)).toHaveCount(3);
  await expect(page).toHaveURL(/\/on-display\/arrange\/one$/);
  await page.getByTestId('arrange-back').click();
  await expect(page.getByTestId('displays-view')).toBeVisible();
});

test('the same by keyboard alone, and Escape leaves it where it was', async ({ page, baseURL }) => {
  const server = await open(page, baseURL, COMPUTER);
  await drag(page, 'Display A').focus();
  await page.keyboard.press('Space');
  await expect(page.getByText('Display A is at 1 of 3.')).toBeAttached();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByText('Display A is at 2 of 3.')).toBeAttached();
  await page.keyboard.press('Space');
  await expect.poll(() => server.tabs()[0].displays).toEqual(['b', 'a', 'c']);
  await expect(drag(page, 'Display A')).toBeFocused();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(standing(page)).toHaveText(['Display B', 'Display A', 'Display C']);
  expect(server.log).toHaveLength(1);
});

test('a change stands through a reload, and Back leaves in one step however many tabs were opened', async ({ page, baseURL }) => {
  await open(page, baseURL, [360, 780], '/library/on-display');
  await page.getByTestId('display-arrange').click();
  await page.getByRole('button', { name: /^One 3 displays/ }).click();
  await page.getByRole('button', { name: 'Move One down' }).click();
  await expect(page.getByText('Moved One down')).toBeVisible();
  // The notice stays until it is answered, and what it lies over can be scrolled clear of it.
  await page.getByTestId('media-canvas').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.getByRole('button', { name: /^Four/ }).click();
  await expect(page).toHaveURL(/\/on-display\/arrange\/four$/);
  await page.reload();
  await expect(tabs(page)).toHaveText(['Two', 'One', 'Three', 'Four']);
  await page.getByTestId('arrange-back').click();
  await expect(page.getByTestId('displays-view')).toBeVisible();
});

for (const size of [SIZES[0], COMPUTER]) {
  test(`a title is put on display from its page and from a tile's menu, at ${size[0]}px`, async ({ page, baseURL }) => {
    const server = await open(page, baseURL, size, '/library/item/plex/42');
    await page.getByTestId('detail-more').click();
    await page.getByRole('menuitem', { name: 'Put on display…' }).click();
    const sheet = page.getByRole('dialog', { name: /^Put .* on display$/ });
    await expect(sheet.getByRole('list', { name: 'Displays' }).getByRole('button')).toHaveCount(4);
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await sheet.getByRole('button', { name: /^Display B/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText(/^Put .* on Display B$/)).toBeVisible();
    expect(server.displays()[1].pins[0]).toBe('plex:42');
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect.poll(() => server.displays()[1].pins).toEqual(['plex:b1', 'plex:b2']);

    await page.goto('/library');
    await page.getByRole('button', { name: /^More actions for/ }).first().click();
    await page.getByRole('menuitem', { name: /^More \(/ }).click();
    await page.getByRole('menuitem', { name: 'Put on display…' }).click();
    await expect(sheet.getByRole('list', { name: 'Displays' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  });
}
