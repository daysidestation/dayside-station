// A device with a long name: the name is cut, never the button that holds it,
// and nothing reaches past the right edge of its box or the window.
import { expect, test } from '@playwright/test';
import { judgeRightEdges } from './library-capture/judgements.mjs';
import { measureRightEdges } from './library-capture/pageProbes.mjs';
import { LONG_DEVICE_NAME, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const DETAIL = `/library?view=detail&contentId=${encodeURIComponent('plex:101')}`;
// What the first screen plays when the names are long (`filmOn`).
const LONG_TITLE = /^Playing The Remarkably Long/;
const homePlay = (page) => page.getByTestId('home-tile-carry-on-plex:101-play');

async function open(page, baseURL, { width, largeText, longNames = true, spot = null }, url, ready) {
  await page.setViewportSize({ width, height: 780 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: longNames, longNames });
  if (spot) await page.route('**/api/v1/media/household/carry-on**', (route) => route.fulfill({ json: {
    degraded: false, nowOn: [], items: [{ contentId: 'plex:101', title: 'The Paper Kite', type: 'movie', duration: 5400, playhead: spot, percent: 40, finished: false, lastPlayed: new Date().toISOString(), deviceId: 'fleet:den-tv' }],
  } }));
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

for (const [width, largeText] of [[360, false], [390, false], [360, true], [390, true], [770, false], [900, false], [1440, false]]) {
  test(`the list of devices at ${width}px${largeText ? ' with large text' : ''}: a long title is cut, what a play does is not, and every row can be reached`, async ({ page, baseURL }) => {
    await open(page, baseURL, { width, largeText }, '/library', 'home-view');
    await page.getByTestId('search-destination-chip').click();
    const list = page.getByTestId('dest-list');
    await list.getByTestId('dest-list-more').click();
    const status = list.getByTestId('dest-list-status-den-tv');
    await expect(status).toContainText(LONG_TITLE);
    expect(await pastTheirEdge(page)).toEqual([]);
    const outcome = status.getByText('will be replaced', { exact: true });
    expect(await outcome.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    await outcome.scrollIntoViewIfNeeded();
    await expect(outcome).toBeInViewport({ ratio: 1 });
    // The list ends inside the window, under its control, and scrolls to its last row.
    const box = await list.boundingBox();
    const control = await page.getByTestId('search-destination-chip').boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(control.y + control.height);
    expect(box.y + box.height).toBeLessThanOrEqual(780);
    const last = list.getByTestId('dest-list-row-local');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
  });
}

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
    // Both at one moment: what is still arriving above them can move the two together.
    const [button, more] = await page.evaluate(() => ['play', 'more'].map((part) => document.querySelector(`[data-testid="home-tile-carry-on-plex:101-${part}"]`).getBoundingClientRect().toJSON()));
    expect(more.x).toBeGreaterThanOrEqual(button.x + button.width);
    expect(more.y + more.height / 2).toBeGreaterThan(button.y);
    expect(more.y + more.height / 2).toBeLessThan(button.y + button.height);
    expect(more.x + more.width).toBeLessThanOrEqual(width);
  });

  test(`an item at ${size}: its button, its menu and its list of devices stay inside`, async ({ page, baseURL }) => {
    await open(page, baseURL, at, DETAIL, 'detail-view');
    const play = page.getByTestId('detail-play-now');
    await expect(play).toContainText(LONG_DEVICE_NAME);
    const { drawn, needed } = await shownWidth(play.locator('.detail-play-words:not([aria-hidden] *)'));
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

  for (const [spot, clock] of [[600, '10:00'], [4222, '1:10:22']]) {
    for (const longNames of [false, true]) {
      test(`an item at ${size} with ${clock} saved, to play ${longNames ? 'on a long-named device' : 'here'}: the time is whole`, async ({ page, baseURL }) => {
        await open(page, baseURL, { ...at, longNames, spot }, DETAIL, 'detail-view');
        const play = page.getByTestId('detail-play-now');
        await expect(play).toHaveAccessibleName(`Resume ${longNames ? `on ${LONG_DEVICE_NAME}` : 'here'} · ${clock}`);
        // Polled: the label slides in as the button's loading sign goes.
        await expect.poll(() => play.evaluate((button) => {
          const time = button.querySelector('.detail-play-time');
          const digits = document.createRange();
          digits.selectNodeContents(time.lastChild);
          const box = digits.getBoundingClientRect();
          const past = [];
          for (let around = time; around !== button.parentElement; around = around.parentElement) {
            const edge = around.getBoundingClientRect();
            if (box.left < edge.left - 1 || box.right > edge.right + 1 || box.top < edge.top - 1 || box.bottom > edge.bottom + 1) past.push(around.className);
          }
          return past;
        })).toEqual([]);
        // Only a long device name is ever cut.
        const words = play.locator('.detail-play-words:not([aria-hidden] *)');
        if (!longNames) expect(await words.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
        expect(await pastTheirEdge(page)).toEqual([]);
      });
    }
  }

  if (width < 768) {
    test(`the phone's search at ${size} stays inside`, async ({ page, baseURL }) => {
      await open(page, baseURL, at, '/library', 'home-view');
      await page.getByTestId('app-tab-search').click();
      await page.getByTestId('search-mode-input').fill('kite');
      const results = page.getByTestId('search-mode-results');
      await expect(results).toContainText('The Paper Kite');
      expect(await pastTheirEdge(page)).toEqual([]);
      // The box has its row beside the close button; where it plays is a line under the filters.
      const box = await page.getByTestId('search-mode-input').boundingBox();
      const close = await page.getByTestId('search-mode-close').boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(width - close.x - close.width - 48);
      const search = page.getByTestId('search-mode');
      const chip = search.getByTestId('search-destination-chip');
      await expect(chip).toHaveAccessibleName(`Plays on ${LONG_DEVICE_NAME}. Change where things play`);
      const filters = await page.getByTestId('scope-chips').boundingBox();
      expect((await chip.boundingBox()).y).toBeGreaterThanOrEqual(filters.y + filters.height);
      // The results stay where they are when the destination changes, and the header follows it.
      const before = await results.boundingBox();
      await chip.click();
      await page.getByTestId('dest-list-row-kitchen').click();
      await expect(chip).toHaveText('Plays on Kitchen');
      expect(await results.boundingBox()).toEqual(before);
      await page.getByTestId('search-mode-close').click();
      await expect(page.getByTestId('media-dock').getByTestId('search-destination-chip')).toHaveText('Plays on Kitchen');
    });
  }
}
