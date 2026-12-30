import { test, expect } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

// The Catalog with its one read held back, then answered.
const shelves = (key, count) => Array.from({ length: count }, (_, at) => ({
  key: `${key}-${at}`, title: `Sample shelf ${at + 1}`, word: null, kind: null, art: null, covers: [], count: 1234, from: [`plex:item:${key}${at}`],
}));
const GROUPS = [
  { title: 'Your lists', shelves: shelves('lists', 3).map((shelf, at) => ({ ...shelf, from: [['plex:playlists', 'program:', 'watchlist:'][at]] })) },
  { title: 'Watch', shelves: shelves('watch', 6) }, { title: 'Listen', shelves: shelves('listen', 8) },
  { title: 'Read', shelves: shelves('read', 4) }, { title: 'Learn', shelves: shelves('learn', 3) },
];
const shots = process.env.LOADING_SHOTS;

for (const width of [360, 900, 1440]) {
  test(`the Catalog keeps still while it is read at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem('media-app.first-use-done', 'done');
      window.shifts = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.shifts.push({ value: entry.value, of: entry.sources.map(({ node }) => node?.className ?? node?.nodeName) });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.routeWebSocket('**/*', () => {});
    const held = Promise.withResolvers();
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/\/$/, '');
      if (!path.endsWith('/api/v1/library')) return route.fulfill({ json: shellAnswer(path) });
      await held.promise;
      return route.fulfill({ json: { groups: GROUPS } });
    });
    const shoot = (name) => shots && page.screenshot({ path: `${shots}/catalog-${width}-${name}.png`, fullPage: true });
    // Where each part stands, by its words or its place: the same question of the shape and of the page.
    const places = () => page.evaluate(() => {
      const top = (node) => Math.round(node.getBoundingClientRect().top);
      const out = {};
      const all = (selector, name) => document.querySelectorAll(`[data-testid="catalog-view"] ${selector}`).forEach((node, at) => { out[`${name} ${at}`] = top(node); });
      all('.catalog-group__title', 'heading');
      all('.catalog-row', 'row');
      return out;
    });
    const expectStill = (before, after) => {
      expect(Object.keys(after)).toEqual(Object.keys(before));
      for (const [part, top] of Object.entries(before)) expect(Math.abs(after[part] - top), part).toBeLessThanOrEqual(2);
    };
    try {
      await page.goto('/library/catalog');
      await expect(page.locator('[data-testid="catalog-list"] .ds-skeleton-line').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      await shoot('1-shape');
      const shape = await places();
      // Five headings, their rows with Favourites, and Other sources.
      expect(Object.keys(shape)).toHaveLength(5 + 25 + 1);
      held.resolve();
      await expect(page.getByTestId('catalog-shelf-watch-0')).toHaveText('Sample shelf 1 1,234');
      await expect(page.locator('.catalog-view .ds-skeleton-line')).toHaveCount(0);
      expectStill(shape, await places());
      await shoot('2-loaded');
      const shifts = await page.evaluate(() => window.shifts);
      const total = shifts.reduce((sum, { value }) => sum + value, 0);
      console.log(`catalog ${width}: layout shift ${total.toFixed(4)}`);
      expect(total, JSON.stringify(shifts)).toBeLessThan(0.05);
    } finally {
      held.resolve();
    }
  });
}
