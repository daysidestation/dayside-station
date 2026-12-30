// The search filters (All, Films, Music…) belong to an open search. At rest the
// header holds the brand, the box, where it plays, the house and the gear.
import { expect, test } from '@playwright/test';
import { judgeOverflow } from './library-capture/judgements.mjs';
import { filtersInTopBar, measureTopBar } from './library-capture/pageProbes.mjs';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const SCOPES = [
  { key: 'all', label: 'All', params: '' },
  { key: 'films', label: 'Films', params: 'source=plex&plex.libraryId=6' },
  { key: 'music', label: 'Music', children: [
    { key: 'albums', label: 'Albums', params: 'source=plex&plex.libraryId=9' },
    { key: 'hymns', label: 'Hymns', params: 'source=singalong' },
  ] },
  ...['Series', 'Audiobooks', 'Magazines', 'Lectures', 'Photographs', 'Radio'].map((label) => ({ key: label.toLowerCase(), label, params: `kind=${label}` })),
];

async function open(page, baseURL, width, { config = { json: { searchScopes: SCOPES } }, playing = false } = {}) {
  await page.setViewportSize({ width, height: 800 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing });
  const searches = [];
  const reads = { config };
  await page.route('**/api/v1/media/config', (route) => route.fulfill(reads.config));
  await page.route('**/api/v1/content/query/search/stream**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const library = params.get('plex.libraryId');
    searches.push([params.get('text'), library]);
    // Three: a filter that finds fewer also looks everywhere else.
    const items = ['One', 'Two', 'Three'].map((name, index) => ({ id: `plex:${library ?? 0}${index}`, source: 'plex', title: `${library ? 'Film' : 'Any'} ${name}`, itemType: 'leaf', metadata: { type: 'movie' } }));
    return route.fulfill({
      contentType: 'text/event-stream',
      body: [{ event: 'results', source: 'plex', items, pending: [] }, { event: 'complete' }].map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
    });
  });
  await page.goto('/library');
  await expect(page.getByTestId('home-view')).toBeVisible();
  if (playing) await expect(page.getByTestId('house-indicator')).toBeVisible();
  // The brand is as wide as its letters: a font that comes in later is not the search moving the header.
  await page.evaluate(() => document.fonts.ready);
  return { searches, reads, box: page.getByTestId('media-search-bar').locator('input'), panel: page.locator('.media-search-dropdown') };
}
const headerBoxes = (page) => page.evaluate(() => {
  const bar = document.querySelector('[data-testid="media-dock"]');
  return [bar, ...bar.children, bar.querySelector('.media-search-input-wrap')].map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height].map(Math.round);
  });
});
const overflowing = async (page) => (await page.evaluate(measureTopBar)).flatMap((pair) => judgeOverflow(pair).failures.map((failure) => failure.name));

for (const width of [770, 900, 1200, 1440]) {
  test(`at ${width}px the filters come and go with the search, and the header never moves`, async ({ page, baseURL }) => {
    const { box, panel, searches } = await open(page, baseURL, width);
    expect(await page.evaluate(filtersInTopBar)).toEqual([]);
    await expect(page.getByTestId('scope-chips')).toHaveCount(0);
    expect(await overflowing(page)).toEqual([]);
    const atRest = await headerBoxes(page);

    await box.click();
    // Every filter is whole and inside the panel, above anything it lists.
    const edges = await panel.boundingBox();
    // The panel starts where its box does: the brand and the rail stay in sight.
    expect(Math.abs(edges.x - (await box.boundingBox()).x)).toBeLessThanOrEqual(2);
    expect(edges.x + edges.width).toBeLessThanOrEqual(width);
    for (const { label } of SCOPES) {
      const chip = panel.getByRole('button', { name: label, exact: true });
      await expect(chip).toBeInViewport({ ratio: 1 });
      const at = await chip.boundingBox();
      expect(at.x, label).toBeGreaterThanOrEqual(edges.x);
      expect(at.x + at.width, label).toBeLessThanOrEqual(edges.x + edges.width);
    }
    expect(await headerBoxes(page)).toEqual(atRest);

    await box.fill('one');
    await expect(panel.getByText('Any One')).toBeVisible();
    const chips = await page.getByTestId('scope-chips').boundingBox();
    expect(chips.y + chips.height).toBeLessThanOrEqual((await panel.getByText('Any One').boundingBox()).y);
    await panel.getByRole('button', { name: 'Films', exact: true }).click();
    await expect(panel.getByText('Film One')).toBeVisible();
    expect(searches).toEqual([['one', null], ['one', '6']]);
    await expect(panel.getByRole('button', { name: 'Films', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(box).toBeFocused();
    expect(await headerBoxes(page)).toEqual(atRest);
    // The box names the filter while it is open, as when it is closed.
    const tag = page.getByTestId('combobox-box-tag');
    await expect(tag).toHaveText('Films');

    // A group opens its own kinds in place. It looks open; only the chosen filter looks chosen.
    const music = panel.getByRole('button', { name: 'Music', exact: true });
    await music.click();
    await expect(panel.getByRole('button', { name: 'Hymns', exact: true })).toBeVisible();
    await expect(box).toBeFocused();
    await page.mouse.move(0, 0);
    const colour = (name) => panel.getByRole('button', { name, exact: true }).evaluate((element) => getComputedStyle(element).color);
    await expect.poll(() => colour('Music')).toBe(await colour('Series'));
    expect(await colour('Films')).not.toBe(await colour('Series'));
    await expect(music.locator('svg')).toBeVisible();

    // Closed, the words stay and the box still says what they search.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(tag).toHaveText('Films');
    expect(await tag.evaluate((element) => element.scrollWidth - element.clientWidth), 'the name is whole').toBeLessThanOrEqual(0);
    expect(await page.evaluate(filtersInTopBar)).toEqual([]);
    expect(await headerBoxes(page)).toEqual(atRest);
  });
}

for (const playing of [false, true]) {
  test(`nothing in the header passes its edge at any width from 1500 to 340px${playing ? ' while a film plays' : ''}, and the box keeps its room`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const { box, panel } = await open(page, baseURL, 1500, { playing });
    await box.fill('one');
    await panel.getByRole('button', { name: 'Audiobooks', exact: true }).click();
    await page.keyboard.press('Escape');
    const wrong = [];
    let was = null;
    for (let width = 1500; width >= 340; width -= 10) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      const now = await page.evaluate(() => {
        const tag = document.querySelector('[data-testid="combobox-box-tag"]');
        return {
          bar: document.querySelector('[data-testid="media-dock"]').getBoundingClientRect().height,
          box: document.querySelector('.media-search-input-wrap')?.getBoundingClientRect().width ?? 0,
          past: document.documentElement.scrollWidth - window.innerWidth,
          tag: Boolean(tag && tag.getBoundingClientRect().width > 0 && tag.scrollWidth <= tag.clientWidth),
        };
      });
      const passes = await overflowing(page);
      if (passes.length || now.past > 0 || now.bar > 57) wrong.push([width, 'passes its edge', passes, now]);
      // From 768px the box is in the header; the chosen filter is named in it, whole.
      if (width >= 768 && (now.box < 220 || !now.tag)) wrong.push([width, 'the box', now]);
      // One rule by the window's width: it never changes by more than the window did, and never grows as the window narrows.
      if (was && now.box && (was.box - now.box > 11 || now.box - was.box > 1)) wrong.push([width, 'jumps', was.box, now.box]);
      was = now;
    }
    expect(wrong).toEqual([]);
  });
}

test('choosing a filter with kinds of its own moves neither the header nor the page', async ({ page, baseURL }) => {
  const { box, panel } = await open(page, baseURL, 1200);
  const host = page.locator('.media-canvas');
  await host.evaluate((element) => { element.scrollTop = 120; });
  const place = () => host.evaluate((element) => element.scrollTop);
  const [scrolled, atRest] = [await place(), await headerBoxes(page)];
  expect(scrolled).toBeGreaterThan(0);
  await box.click();
  await panel.getByRole('button', { name: 'Music', exact: true }).click();
  await panel.getByRole('button', { name: 'Hymns', exact: true }).click();
  expect([await place(), await headerBoxes(page)]).toEqual([scrolled, atRest]);
});

for (const width of [340, 390, 767]) {
  test(`a phone's search at ${width}px always shows the chosen filter, typed in or not`, async ({ page, baseURL }) => {
    await open(page, baseURL, width);
    await page.getByTestId('app-tab-search').click();
    const search = page.getByTestId('search-mode');
    const chosen = search.getByRole('button', { name: 'Radio', exact: true });
    await chosen.click();
    await expect(chosen).toBeInViewport({ ratio: 1 });
    await search.getByTestId('search-mode-input').fill('one');
    await expect(search.getByText('Any One').or(search.getByText('Film One')).first()).toBeVisible();
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    await expect(chosen).toBeInViewport({ ratio: 1 });
    // One tap takes it away again.
    await search.getByRole('button', { name: 'All', exact: true }).click();
    await expect(chosen).toHaveAttribute('aria-pressed', 'false');
  });
}

for (const width of [770, 900, 1440]) {
  test(`at ${width}px with large text the open search leaves the rail in sight`, async ({ page, baseURL }) => {
    const { box, panel } = await open(page, baseURL, width, { playing: true });
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const atRest = await headerBoxes(page);
    await box.click();
    await panel.getByRole('button', { name: 'Music', exact: true }).click();
    await panel.getByRole('button', { name: 'Hymns', exact: true }).click();
    const rail = await page.getByTestId('app-nav').boundingBox();
    await expect.poll(async () => (await panel.boundingBox()).x).toBeGreaterThanOrEqual(rail.x + rail.width);
    const edges = await panel.boundingBox();
    expect(edges.x + edges.width).toBeLessThanOrEqual(width);
    // The chosen filter stays in sight when its group is pressed again.
    await panel.getByRole('button', { name: 'Music', exact: true }).click();
    await expect(panel.getByRole('group', { name: 'Music:' }).getByRole('button', { name: 'Hymns', exact: true })).toBeInViewport({ ratio: 1 });
    expect(await headerBoxes(page)).toEqual(atRest);
  });
}

test('the keyboard reaches the filters and comes back', async ({ page, baseURL, browserName }) => {
  const { box, panel } = await open(page, baseURL, 1200);
  const filter = (name) => panel.getByRole('button', { name, exact: true });
  await box.fill('one');
  await expect(panel.getByText('Any One')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(panel.locator('[data-highlighted="true"]')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(filter('All')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Film One')).toBeVisible();
  await expect(filter('Films')).toBeFocused();
  // An arrow goes back to the box and moves through what was found.
  await page.keyboard.press('ArrowDown');
  await expect(box).toBeFocused();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(box).toBeFocused();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(box).toHaveValue('one');
  // Past the last filter Tab leaves the search for the control after the box.
  await page.getByTestId('settings-menu-trigger').focus();
  await box.focus();
  // Tab goes to the filters once they are there; before that it is the page's own.
  await expect(filter('All')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(filter('All')).toBeFocused();
  for (let index = 0; index < SCOPES.length; index += 1) await page.keyboard.press('Tab');
  await expect(panel).toBeHidden();
  // Safari's Tab steps over buttons on every page, so where it goes next is its own.
  if (browserName === 'webkit') return;
  expect(await page.evaluate(() => Boolean(document.activeElement.closest('[data-testid="media-dock"]')) && document.activeElement.tagName)).toBe('BUTTON');
});

test('filters that could not be loaded are asked for again without closing the search', async ({ page, baseURL }) => {
  const { box, panel, reads } = await open(page, baseURL, 1200, { config: { status: 503, json: {} } });
  await box.click();
  const retry = panel.getByRole('button', { name: 'Retry loading search scopes' });
  await expect(retry).toBeVisible();
  reads.config = { json: { searchScopes: SCOPES } };
  await retry.click();
  await expect(panel.getByRole('button', { name: 'Films', exact: true })).toBeVisible();
  await expect(box).toBeFocused();
});

test('a tablet with something playing keeps the box and the tag usable', async ({ page, baseURL }) => {
  const { box, panel } = await open(page, baseURL, 780, { playing: true });
  await box.fill('one');
  await panel.getByRole('button', { name: 'Audiobooks', exact: true }).click();
  await expect(page.getByTestId('combobox-box-tag')).toBeVisible();
  expect(await box.evaluate((input) => input.clientWidth - parseFloat(getComputedStyle(input).paddingLeft) - parseFloat(getComputedStyle(input).paddingRight))).toBeGreaterThan(70);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('combobox-box-tag')).toBeVisible();
  expect(await overflowing(page)).toEqual([]);
});
