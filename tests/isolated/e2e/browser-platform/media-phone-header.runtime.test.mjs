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
  await page.goto('/media');
  await expect(page.getByTestId('home-view')).toBeVisible();
  if (largeText) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  if (conditions.longNames) await expect(destination(page)).toContainText(LONG_DEVICE_NAME);
  if (conditions.playing && size.width < 768) await expect(page.getByTestId('app-tab-fleet')).toHaveAccessibleName(/^Devices \(1 playing\)$/);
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
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await expect(destination(page)).toHaveAccessibleName(conditions.longNames
        ? `Plays on ${LONG_DEVICE_NAME}. Change where things play` : 'Plays on This browser. Change where things play');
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
  });
}

test('the destination list and the naming card open inside a 360px screen', async ({ page, baseURL }) => {
  await open(page, baseURL, { width: 360, height: 780 }, { ...IDLE, firstUseCard: true });
  const inside = async (locator) => {
    const box = await locator.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y + box.height).toBeLessThanOrEqual(780);
    return box;
  };
  const card = await inside(page.getByTestId('first-use-card'));
  const firstRow = await page.getByTestId('home-view').getByText('The Paper Kite', { exact: true }).first().boundingBox();
  expect(card.y).toBeGreaterThan(firstRow.y + firstRow.height);
  // Reaching for the control answers the card, and the list opens.
  await destination(page).click();
  await expect(page.getByTestId('first-use-card')).toBeHidden();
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

for (const width of [780, 820, 900]) {
  test(`a tablet's search box stays inside the header at ${width}px while a film plays`, async ({ page, baseURL }) => {
    await open(page, baseURL, { width, height: 900 }, LONG);
    await expect(page.getByTestId('house-indicator')).toBeVisible();
    expect(await overflowing(page)).toEqual([]);
    expect(await page.locator('.media-search-input-wrap').evaluate((element) => element.clientWidth)).toBeGreaterThan(150);
  });
}
