// A device with a long name: the name is cut, never the button that holds it,
// and nothing reaches past the right edge of its box or the window.
import { expect, test } from '@playwright/test';
import { judgeRightEdges } from './library-capture/judgements.mjs';
import { measureRightEdges } from './library-capture/pageProbes.mjs';
import { LONG_DEVICE_NAME, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const DETAIL = `/library?view=detail&contentId=${encodeURIComponent('plex:101')}`;
const homePlay = (page) => page.getByTestId('home-tile-carry-on-plex:101-play');

async function open(page, baseURL, { width, largeText }, url, ready) {
  await page.setViewportSize({ width, height: 780 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: true, longNames: true });
  await page.route('**/api/v1/content/query/search/stream**', (route) => route.fulfill({
    contentType: 'text/event-stream',
    body: [{ event: 'results', source: 'plex', items: [{ id: 'plex:101', source: 'plex', title: 'The Paper Kite', itemType: 'leaf', metadata: { type: 'movie' } }], pending: [] }, { event: 'complete' }]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
  }));
  await page.goto(url);
  if (largeText) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await expect(page.getByTestId(ready)).toBeVisible();
}
const pastTheirEdge = async (page) => judgeRightEdges(await page.evaluate(measureRightEdges)).failures;
/** How much of the words' start is drawn: a cut must leave "Play on" whole. */
const shownWidth = (label) => label.evaluate((element) => {
  const words = document.createRange();
  words.setStart(element.firstChild, 0);
  words.setEnd(element.firstChild, element.textContent.indexOf(' on ') + 3);
  return { drawn: element.clientWidth, needed: words.getBoundingClientRect().width };
});

for (const [width, largeText] of [[360, false], [390, false], [360, true], [390, true], [900, false]]) {
  const at = { width, largeText };
  const size = `${width}px${largeText ? ' with large text' : ''}`;

  test(`Home at ${size}: the play button is cut to its column, its menu beside it`, async ({ page, baseURL }) => {
    await open(page, baseURL, at, '/library', 'home-view');
    const play = homePlay(page);
    await expect(play).toContainText(LONG_DEVICE_NAME);
    await expect(play).toHaveAccessibleName(`Play The Paper Kite on ${LONG_DEVICE_NAME}`);
    expect(await pastTheirEdge(page)).toEqual([]);
    const { drawn, needed } = await shownWidth(play.locator('.home-tile-play-words'));
    expect(drawn).toBeGreaterThan(needed);
    const button = await play.boundingBox();
    const more = await page.getByTestId('home-tile-carry-on-plex:101-more').boundingBox();
    expect(more.x).toBeGreaterThanOrEqual(button.x + button.width);
    expect(more.y + more.height / 2).toBeGreaterThan(button.y);
    expect(more.y + more.height / 2).toBeLessThan(button.y + button.height);
    expect(more.x + more.width).toBeLessThanOrEqual(width);
  });

  test(`an item at ${size}: its button, its menu and its list of devices stay inside`, async ({ page, baseURL }) => {
    await open(page, baseURL, at, DETAIL, 'detail-view');
    const play = page.getByTestId('detail-play-now');
    await expect(play).toContainText(LONG_DEVICE_NAME);
    const { drawn, needed } = await shownWidth(play.locator('.detail-play-label > span').first());
    expect(drawn).toBeGreaterThan(needed);
    expect(await pastTheirEdge(page)).toEqual([]);
    await page.getByRole('button', { name: /^More/ }).first().click();
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await pastTheirEdge(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Choose where to play/ }).click();
    await expect(page.getByTestId('detail-play-choose-list')).toBeVisible();
    expect(await pastTheirEdge(page)).toEqual([]);
  });

  if (width < 768) {
    test(`the phone's search at ${size} stays inside`, async ({ page, baseURL }) => {
      await open(page, baseURL, at, '/library', 'home-view');
      await page.getByTestId('app-tab-search').click();
      await page.getByTestId('search-mode-input').fill('kite');
      await expect(page.getByTestId('search-mode-results')).toContainText('The Paper Kite');
      expect(await pastTheirEdge(page)).toEqual([]);
    });
  }
}
