import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

// A shelf of films as large as a real one: a grid of covers, close together, that stays quick to scroll.
const TOTAL = 3656;
const svg = (w, h) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#365"/></svg>`);
const poster = svg(200, 300);
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const letterOf = (i) => LETTERS[Math.floor((i / TOTAL) * LETTERS.length)];
const film = (i, id = `plex:${1000 + i}`) => ({
  id, title: `${letterOf(i) === '#' ? 1 : letterOf(i)} sample film with a name of some length ${i}`, type: 'movie', itemType: 'leaf', year: 1950 + (i % 70),
  duration: 5400, thumbnail: poster, art: { url: poster, shape: 'tall' },
});
const shelf = { shelf: { key: 'movies', title: 'Movies', kind: 'film', from: ['plex:6'] }, panels: [{ key: 'all', title: 'All', count: TOTAL }, { key: 'genres', title: 'Genres', count: 20 }], panel: 'all' };

const answer = ({ pathname, searchParams }) => {
  if (pathname.endsWith('/library/shelf/movies')) {
    const skip = Number(searchParams.get('skip')) || 0;
    const take = Math.min(200, Number(searchParams.get('take')) || 50);
    return { ...shelf, items: Array.from({ length: Math.min(take, TOTAL - skip) }, (_, i) => film(skip + i)), total: TOTAL };
  }
  if (pathname.endsWith('/api/v1/library')) return { groups: [{ title: 'Watch', shelves: [{ ...shelf.shelf, count: TOTAL }] }] };
  if (/firstCharacter\/S/.test(decodeURIComponent(pathname))) return { items: Array.from({ length: 30 }, (_, i) => film(2600 + i)), total: 30 };
  if (pathname.includes('firstCharacter')) return { items: LETTERS.map((title) => ({ id: `plex:letter/${title}`, title, itemType: 'container' })), total: LETTERS.length };
  if (pathname.includes('recentlyAdded')) return { items: Array.from({ length: 14 }, (_, i) => film(i, `plex:9${i}`)), total: 14 };
  return undefined;
};
const open = (page, width) => openHeld(page, { name: 'shelf-grid', width, url: '/library/catalog/movies', answer });
const covers = (page) => page.locator('.browse-list--covers .browse-row--item');

/** How many covers stand whole in the window with their names, and how many across. */
const inSight = (page) => page.evaluate(() => {
  const under = document.querySelector('.media-canvas').getBoundingClientRect().bottom;
  const boxes = [...document.querySelectorAll('.browse-list--covers .browse-row--item')].map((el) => el.getBoundingClientRect()).filter((box) => box.height > 0);
  const across = boxes.filter((box) => Math.abs(box.top - boxes[0].top) < 1);
  return { whole: boxes.filter((box) => box.bottom <= under).length, across: across.length, wide: across[0].width };
});

test('at 1440 sixteen films are in sight at once', async ({ page }) => {
  await open(page, 1440);
  await expect(covers(page).first()).toBeVisible();
  const { whole, across } = await inSight(page);
  expect(whole).toBeGreaterThanOrEqual(16);
  expect(across).toBe(8);
});

for (const width of [360, 390]) {
  test(`at ${width} three stand across, and nothing is wider than the page`, async ({ page }) => {
    await open(page, width);
    await expect(covers(page).first()).toBeVisible();
    const { across, wide } = await inSight(page);
    expect(across).toBe(3);
    expect(wide).toBeGreaterThan(95);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('on a phone two rows of covers are in sight, and the letters are one press away', async ({ page }) => {
  await open(page, 360);
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.locator('.browse-all [data-row-at="0"]')).toBeVisible();
  // Play, Shuffle and More stand on one line.
  const lines = await page.locator('.browse-header--bare .detail-row-one > *').evaluateAll((els) => els.map((el) => { const box = el.getBoundingClientRect(); return Math.round(box.top + box.height / 2); }));
  expect(lines).toHaveLength(3);
  expect(Math.max(...lines) - Math.min(...lines)).toBeLessThanOrEqual(2);
  const under = await page.evaluate(() => document.querySelector('.media-canvas').getBoundingClientRect().bottom);
  const cover = await page.locator('.browse-all [data-row-at="0"] .art-frame').boundingBox();
  expect(cover.y + cover.height).toBeLessThanOrEqual(under);

  await page.getByTestId('browse-letters-open').click();
  const letters = page.getByRole('dialog', { name: 'Jump to a letter' }).getByTestId('browse-letters');
  await expect(letters.getByRole('button')).toHaveCount(27);
  await page.keyboard.press('Escape');
  await expect(letters).toHaveCount(0);
  await expect(page.getByTestId('browse-letters-open')).toBeFocused();
});

test('every row of the grid is as tall, also where rows are not drawn in full', async ({ page }) => {
  await open(page, 1440);
  const all = page.locator('.browse-all [data-row-at]');
  await expect(all.first()).toBeVisible();
  const canvas = page.locator('.media-canvas');
  for (let turn = 0; turn < 12; turn += 1) {
    await canvas.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(150);
  }
  expect(await all.count()).toBeGreaterThan(400);
  const { heights, drawn } = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.browse-all [data-row-at]')];
    return { heights: [...new Set(rows.map((el) => Math.round(el.getBoundingClientRect().height)))], drawn: rows.filter((el) => el.querySelector('button')).length };
  });
  expect(heights).toHaveLength(1);
  expect(drawn).toBeLessThan(200);
  // Back at the top the first rows are drawn again, and the letter being read is marked.
  await canvas.evaluate((el) => { el.scrollTop = 0; });
  await expect(all.first().locator('button').first()).toBeVisible();
  await expect(page.getByTestId('browse-letter-link-#')).toHaveAttribute('aria-current', 'true');
});

test('a keyboard or a remote control sees what it stands on: ▶ and ⋮ show with focus', async ({ page }) => {
  await open(page, 1440);
  const row = page.locator('.browse-all [data-row-at="0"]');
  await row.locator('.result-row-main').focus();
  await expect(row.locator('.media-result-actions')).toHaveCSS('opacity', '1');
  await page.keyboard.press('Tab');
  await expect(row.locator('.result-play-icon')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row.locator('[data-testid^="result-more-"]')).toBeFocused();
  await expect(row.locator('.media-result-actions')).toHaveCSS('opacity', '1');
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true });
  const seen = (mark) => mark.evaluate((el) => {
    const { width, height } = el.getBoundingClientRect();
    for (let at = el; at; at = at.parentElement) if (getComputedStyle(at).opacity === '0') return false;
    return width > 0 && height > 0;
  });

  test('each cover has its ⋮, whose first entry plays', async ({ page }) => {
    await open(page, 360);
    const more = page.locator('.browse-all [data-row-at="0"] [data-testid^="result-more-"]');
    await more.scrollIntoViewIfNeeded();
    expect(await seen(more)).toBe(true);
    const { width, height } = await more.boundingBox();
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(40);
    await more.click();
    await expect(page.getByRole('menuitem').first()).toContainText('Play');
  });

  test('the ⋮ of a line in a list shows when a key stands on it', async ({ page }) => {
    await openHeld(page, { name: 'shelf-list', width: 360, url: '/library/catalog/plex/playlists', answer: ({ pathname }) => (pathname.includes('/list/plex/playlists')
      ? { items: Array.from({ length: 9 }, (_, i) => ({ id: `plex:${60 + i}`, title: `Sample mix ${i}`, type: 'playlist', itemType: 'container', childCount: 9, thumbnail: poster, art: { url: poster, shape: 'square' } })), total: 9 } : undefined) });
    const more = page.getByTestId('result-more-plex:60');
    await expect(page.getByTestId('browse-row-plex:60')).toBeVisible();
    expect(await seen(more)).toBe(false);
    await page.getByTestId('browse-open-plex:60').focus();
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    expect(await seen(more)).toBe(true);
  });
});

test.describe('far down the shelf', () => {
  const canvas = (page) => page.locator('.media-canvas');
  /** Scrolls until the row at this place is read, and to it. */
  const goTo = async (page, at) => {
    const row = page.locator(`.browse-all [data-row-at="${at}"]`);
    await expect(async () => {
      await canvas(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await expect(row).toBeAttached({ timeout: 40 });
    }).toPass({ intervals: [30], timeout: 90_000 });
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(row.locator('.result-row-main')).toBeVisible();
    return row;
  };

  test('an unavailable shelf keeps its titles and reports a failed refresh', async ({ page }) => {
    test.setTimeout(90000);
    const refresh = [];
    page.on('console', message => {
      const match = message.text().match(/^\[Logger\] ui\.loading\.complete (.*)$/);
      if (!match) return;
      const event = JSON.parse(match[1]);
      if (event.componentId === 'BrowsePage' && event.waitType === 'refresh') refresh.push(event.outcome);
    });
    let restoring = false;
    const held = Promise.withResolvers();
    const probe = await openHeld(page, {
      name: 'shelf-unavailable', width: 360, url: '/library/catalog/movies',
      answer: url => restoring && url.pathname.endsWith('/library/shelf/movies') ? held.promise : answer(url),
    });
    const row = await goTo(page, 400);
    await row.locator('.result-row-main').click();
    await expect(page).toHaveURL(/plex\/1400$/);
    restoring = true;
    await page.goBack();
    await expect(row).toBeInViewport();
    await probe.settle();
    held.resolve({ items: [], total: 0, unavailable: ['plex:6'] });
    await expect.poll(() => refresh).toEqual(['failed']);
    await expect(row.locator('.result-row-main')).toContainText('sample film with a name');
    await expect(page.getByTestId('browse-dispatch-play')).toBeEnabled();
  });

  for (const width of [360, 1440]) {
    test(`a cold shelf keeps its navigation through failure and an empty Retry at ${width}`, async ({ page }) => {
      // Capture the first committed header before Playwright can miss a quick response.
      await page.addInitScript(() => {
        window.shelfFrames = [];
        const sample = () => {
          const slot = document.querySelector('[data-testid="browse-view-loading"] .ds-slot__body');
          const selectors = ['.browse-page-title', '.browse-header--bare', '.browse-panels'];
          const shapes = selectors.map(s => document.querySelector(s + ' .ds-skeleton'));
          if (!slot || !shapes.every(Boolean)) return;
          const [fade] = slot.getAnimations();
          const visible = shapes.map(node => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
          window.shelfFrames.push({ delay: fade?.effect.getTiming().delay, time: fade?.currentTime ?? 0, visible });
        };
        new MutationObserver(sample).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-hold-shelf'] });
      });
      const first = Promise.withResolvers();
      const slow = Promise.withResolvers();
      const retry = Promise.withResolvers();
      let reads = 0;
      const probe = await openHeld(page, {
        width, name: 'shelf-empty', url: '/library/catalog/movies',
        answer: url => url.pathname.endsWith('/library/shelf/movies')
          ? [first, slow, retry][reads++].promise : answer(url),
      });
      const loading = page.getByTestId('browse-view-loading');
      await expect(loading.locator('.result-row-main').first()).toBeVisible();
      await probe.settle();
      const anchors = ['[data-testid="media-dock"]', '.media-nav-item--active', '.browse-page-title', '.browse-panels'];
      const before = await probe.places(anchors);
      await page.evaluate(() => { window.shifts = []; });
      const list = await probe.places(['.browse-view .ds-slot']);
      const frames = await page.evaluate(() => window.shelfFrames);
      expect(frames[0].visible).toEqual([false, false, false]);
      expect(frames.at(-1).visible).toEqual([true, true, true]);
      expect(frames.at(-1).time).toBeGreaterThanOrEqual(frames.at(-1).delay);
      first.resolve({ status: 503 });
      const button = page.getByTestId('browse-view-error').getByRole('button', { name: 'Retry' });
      await expect(button).toBeVisible();
      probe.expectStill(list, await probe.places(Object.keys(list)));
      probe.expectStill(before, await probe.places(anchors));
      await page.evaluate(() => { window.shelfFrames = []; });
      await button.press('Enter');
      await expect(loading).toBeVisible();
      await probe.settle();
      const delayed = await page.evaluate(() => window.shelfFrames);
      expect(delayed[0].delay).toBe(140);
      expect(delayed[0].time).toBeLessThan(140);
      expect(delayed[0].visible).toEqual([false, false, false]);
      expect(delayed.at(-1).time).toBeGreaterThanOrEqual(140);
      expect(delayed.at(-1).visible).toEqual([true, true, true]);
      slow.resolve({ status: 503 });
      await expect(button).toBeVisible();
      await page.evaluate(() => { window.shelfFrames = []; });
      retry.resolve({ ...shelf, items: [], total: 0 });
      await button.press('Enter');
      await expect(page.getByTestId('browse-empty')).toBeVisible();
      const fast = await page.evaluate(() => window.shelfFrames);
      console.log(JSON.stringify({ width, delayed: [delayed[0], delayed.at(-1)], fast: fast[0] }));
      expect(fast[0].delay).toBe(140);
      expect(fast.every(frame => frame.visible.every(value => !value))).toBe(true);
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      await probe.expectNoShift();
    });

    test(`a restored shelf withdraws denied titles through Retry at ${width}`, async ({ page }) => {
      test.setTimeout(90000);
      const events = [];
      page.on('console', message => {
        const match = message.text().match(/^\[Logger\] ui\.loading\.complete (.*)$/);
        if (!match) return;
        const event = JSON.parse(match[1]);
        if (event.componentId === 'BrowsePage') events.push(event);
      });
      const refusal = Promise.withResolvers();
      const retry = Promise.withResolvers();
      let restored = false;
      let reads = 0;
      const probe = await openHeld(page, {
        name: 'shelf-denial', width, url: '/library/catalog/movies',
        answer: url => {
          if (!url.pathname.endsWith('/library/shelf/movies')) return answer(url);
          if (!restored) return { ...answer(url), shelf: { ...shelf.shelf, title: 'Private films' } };
          if (!reads++) return refusal.promise;
          return retry.promise.then(() => {
            const result = answer(url);
            return { ...result, items: result.items.map(row => ({ ...row, title: 'Fresh ' + row.id })) };
          });
        },
      });
      const row = await goTo(page, 400);
      await row.locator('.result-row-main').click();
      await expect(page).toHaveURL(/plex\/1400$/);
      restored = true;
      await page.goBack();
      await expect(row).toBeInViewport();
      await expect.poll(() => reads).toBe(1);
      await expect(page.getByTestId('browse-page-title')).toHaveText('Private films');
      await page.getByTestId('browse-dispatch-more').click();
      const queue = page.getByTestId('browse-dispatch-queue');
      await expect(queue).toBeVisible();
      await expect(queue).toContainText('Add to Queue');
      await expect(queue).toBeEnabled();
      const withdrawn = async () => {
        await expect(queue).toHaveCount(0);
        await expect(page.getByTestId('browse-dispatch-header')).toHaveCount(0);
        await expect(page.getByTestId('browse-panels')).toHaveCount(0);
        await expect(page.getByText('Private films', { exact: true })).toHaveCount(0);
        await expect(page).not.toHaveTitle(/Private films/);
        await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
      };
      await probe.settle();
      const anchors = ['[data-testid="media-dock"]', '.media-nav-item--active', '.media-canvas'];
      const before = await probe.places(anchors);
      await page.evaluate(() => { window.shifts = []; });
      refusal.resolve({ status: 403 });
      const error = page.getByTestId('browse-view-error');
      await expect(error.getByRole('alert')).toBeVisible();
      await expect(page.getByText(/sample film with a name/)).toHaveCount(0);
      await withdrawn();
      await error.getByRole('button', { name: 'Retry' }).press('Enter');
      await expect(page.getByTestId('browse-view-loading')).toBeVisible();
      await probe.settle();
      await expect(row).toHaveCount(0);
      await withdrawn();
      await expect(page.getByTestId('browse-view-loading').locator('[aria-hidden=true] :is(button:enabled,input:enabled,a[href],[tabindex="0"])')).toHaveCount(0);
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
      await expect.poll(() => events.filter(e => e.waitType === 'refresh').map(e => e.outcome)).toEqual(['failed']);
      retry.resolve();
      await expect(row.locator('.result-row-main')).toContainText('Fresh plex:1400');
      await expect(page.getByTestId('browse-page-title')).toHaveText('Movies');
      await expect(page.getByTestId('browse-dispatch-play')).toBeEnabled();
      await expect(queue).toHaveCount(0);
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      await probe.expectNoShift();
      console.log(JSON.stringify({ width, before, after, events }));
      expect(events.at(-1)).toMatchObject({ waitType: 'api', outcome: 'loaded' });
      expect(events.at(-1).visibleMs).toBeGreaterThan(0);
      expect(events.every(e => !e.missing)).toBe(true);
      expect(new Set(events.map(e => e.waitId)).size).toBe(events.length);
    });
  }

  for (const width of [390, 1440]) {
    test(`Back from a film under S comes to the same film, at ${width}`, async ({ page }) => {
      test.setTimeout(180_000);
      const asked = [];
      page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname.endsWith('/library/shelf/movies')) asked.push([Number(url.searchParams.get('skip')) || 0, Number(url.searchParams.get('take'))]); });
      await open(page, width);
      const at = 2600;
      expect(letterOf(at)).toBe('S');
      const row = await goTo(page, at);
      await expect(row.locator('button').first()).toBeVisible();
      const before = (await row.boundingBox()).y;
      asked.length = 0;
      await row.locator('.result-row-main').click();
      await expect(page).toHaveURL(/plex\/3600$/);
      await page.goBack();
      await expect(row).toBeInViewport();
      await expect(row.locator('.result-row-main')).toBeFocused();
      expect(Math.abs((await row.boundingBox()).y - before)).toBeLessThanOrEqual(2);
      // Only the films around it were read again.
      expect(asked.reduce((sum, [, take]) => sum + take, 0)).toBeLessThanOrEqual(400);
    });
  }

  for (const width of [390, 1440]) {
    test(`after a reload the way back draws the film first and holds it while those above it come, one asked for twice, at ${width}`, async ({ page }) => {
      test.setTimeout(180_000);
      await open(page, width);
      const row = await goTo(page, 2600);
      await expect(row.locator('button').first()).toBeVisible();
      await row.locator('.result-row-main').click();
      await expect(page).toHaveURL(/plex\/3600$/);
      await page.reload();
      const asked = [];
      const above = Promise.withResolvers();
      await page.route('**/api/v1/library/shelf/movies**', async (route) => {
        const skip = Number(new URL(route.request().url()).searchParams.get('skip')) || 0;
        asked.push(skip);
        if (skip < 2400) await above.promise;
        if (skip === 1700 && asked.filter((at) => at === 1700).length === 1) { await route.abort(); return; }
        await route.fallback();
      });
      await page.goBack();
      await expect(row).toBeInViewport({ ratio: 0.9 });
      await expect(row.locator('.result-row-main')).toBeFocused();
      const top = (await row.boundingBox()).y;
      expect(asked[0]).toBe(2500);
      expect(await page.locator('.browse-all [data-row-at]').count()).toBeGreaterThanOrEqual(2700);
      above.resolve();
      await expect(page.locator('.browse-all [data-row-at][aria-hidden="true"]')).toHaveCount(0, { timeout: 60_000 });
      expect(Math.abs((await row.boundingBox()).y - top)).toBeLessThanOrEqual(2);
      await expect(row.locator('.result-row-main')).toBeFocused();
      expect(asked.filter((at) => at === 1700)).toHaveLength(2);
      expect(asked.filter((at) => at === 2500)).toHaveLength(1);
    });
  }

  test('a row that wakes is the same element; the whole shelf stays light, and a fast jump finds its films drawn', async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, 1440);
    await goTo(page, TOTAL - 1);
    const drawn = () => page.locator('.browse-all [data-row-at]').evaluateAll((els) => ({ all: els.length, awake: els.filter((el) => el.querySelector('button')).length }));
    await expect.poll(async () => (await drawn()).awake).toBeLessThan(250);
    expect((await drawn()).all).toBe(TOTAL);
    const cdp = await page.context().newCDPSession(page);
    const used = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const { metrics } = await cdp.send('Performance.getMetrics');
      return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    };
    await cdp.send('Performance.enable');
    const first = await used();
    const middle = page.locator('.browse-all [data-row-at="1800"]');
    expect(await middle.locator('button').count()).toBe(0);
    await middle.evaluate((el) => { window.sameRow = el; });
    for (const at of [3, 3400, 900, 3000, 20, 2500, 1800]) {
      const target = page.locator(`.browse-all [data-row-at="${at}"]`);
      await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(target.locator('button').first()).toBeVisible({ timeout: 3000 });
    }
    expect(await middle.evaluate((el) => el === window.sameRow)).toBe(true);
    const last = await used();
    test.info().annotations.push({ type: 'memory', description: `${Math.round(first.JSHeapUsedSize / 1e6)} -> ${Math.round(last.JSHeapUsedSize / 1e6)} MB, ${first.Nodes} -> ${last.Nodes} nodes` });
    console.log(test.info().annotations.at(-1).description);
    // Going up and down leaves nothing behind.
    expect(last.JSHeapUsedSize).toBeLessThan(first.JSHeapUsedSize * 1.3 + 10e6);
    expect(last.JSHeapUsedSize).toBeLessThan(250e6);
  });

  test('a letter opens its films, and Back is where the shelf was left', async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, 1440);
    await goTo(page, 1500);
    const top = await canvas(page).evaluate((el) => el.scrollTop);
    await page.getByTestId('browse-letter-link-S').click();
    await expect(page.getByTestId('browse-letter-link-S')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('.browse-row--item')).toHaveCount(30);
    await page.goBack();
    await expect(page.locator('.browse-all [data-row-at="1500"]')).toBeInViewport();
    expect(Math.abs(await canvas(page).evaluate((el) => el.scrollTop) - top)).toBeLessThanOrEqual(2);
  });

  test('the keyboard keeps its film while the shelf is scrolled far away, and shows it on the way on', async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, 1440);
    const row = await goTo(page, 700);
    await row.locator('.result-row-main').focus();
    await canvas(page).evaluate((el) => { el.scrollTop = 0; });
    await expect(page.locator('.browse-all [data-row-at="0"] button').first()).toBeVisible();
    await expect(row.locator('.result-row-main')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(row.locator('.result-play-icon')).toBeFocused();
    await expect(row).toBeInViewport();
    await expect(row.locator('.media-result-actions')).toHaveCSS('opacity', '1');
    await page.keyboard.press('Tab');
    await expect(row.locator('[data-testid^="result-more-"]')).toBeFocused();
  });
});
