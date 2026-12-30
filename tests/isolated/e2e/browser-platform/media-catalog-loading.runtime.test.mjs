import { test, expect } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

// The Catalog with every read held back in turn: the root, its libraries, each count.
const library = (n, title, type) => ({ id: `plex:library/sections/${n}/all`, title, type, itemType: 'container', sourceType: 'librarySection' });
const named = (from, type, titles) => titles.map((title, at) => library(from + at, title, type));
const LIBRARIES = [
  ...named(1, 'movie', ['Movies', 'Documentaries', 'Stage', 'Short Films', 'Home Movies']),
  ...named(11, 'show', ['TV Shows', 'Cooking', 'Nature Series', 'Fitness', 'Lectures', 'Slow TV', 'Travel']),
  ...named(21, 'artist', ['Music', 'Ambient', 'Audio Plays', 'Children’s Music', 'Stories', 'Education', 'Industrial', 'Choral', 'Sound Effects', 'Speech']),
];
const source = (name) => ({ id: `${name}:`, title: name, itemType: 'container' });
const ROOT = ['plex', 'abs', 'komga', 'singalong', 'art', 'app'].map(source);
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
    const gates = { root: Promise.withResolvers(), libraries: Promise.withResolvers(), counts: Promise.withResolvers() };
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace(/\/$/, '');
      const reply = (json) => route.fulfill({ json });
      if (!path.includes('/api/v1/list')) return reply(shellAnswer(path));
      const first = url.searchParams.get('take') === '3';
      if (path.endsWith('/list')) { await gates.root.promise; return reply({ items: ROOT, total: ROOT.length }); }
      if (path.endsWith('/list/plex') && !first) { await gates.libraries.promise; return reply({ items: LIBRARIES, total: LIBRARIES.length }); }
      await gates.counts.promise;
      return reply({ items: ['First sample', 'Second sample', 'Third sample'].map((title) => ({ id: `x:${title}`, title, itemType: 'container' })), total: 1234 });
    });
    const shoot = (name) => shots && page.screenshot({ path: `${shots}/catalog-${width}-${name}.png`, fullPage: true });
    // Where each part stands, by its words or its place: the same question of the shape and of the page.
    const places = () => page.evaluate(() => {
      const top = (node) => Math.round(node.getBoundingClientRect().top);
      const view = document.querySelector('[data-testid="browse-view"]');
      const out = {};
      view.querySelectorAll('.browse-group-title').forEach((node) => { out[node.textContent] = top(node); });
      view.querySelectorAll('.browse-group .browse-row').forEach((node, at) => { out[`row ${at}`] = top(node); });
      out.featured = top(view.querySelector('.browse-row--source'));
      out['other sources'] = top(view.querySelector('.browse-sources-title'));
      return out;
    });
    const expectStill = (before, after) => {
      expect(Object.keys(after)).toEqual(Object.keys(before));
      for (const [part, top] of Object.entries(before)) expect(Math.abs(after[part] - top), part).toBeLessThanOrEqual(8);
    };
    try {
      await page.goto('/library?view=browse');
      await expect(page.getByTestId('browse-view-loading')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      await shoot('1-shape');
      const shape = await places();
      expect(Object.keys(shape)).toHaveLength(4 + 24 + 2);
      gates.root.resolve();
      await expect(page.getByTestId('browse-libraries')).toBeVisible();
      expectStill(shape, await places());
      gates.libraries.resolve();
      await expect(page.getByTestId('browse-group-films')).toBeVisible();
      expectStill(shape, await places());
      await shoot('2-counts-on-their-way');
      gates.counts.resolve();
      await expect(page.getByTestId('browse-row-count-plex:library/sections/1/all')).toHaveText('1,234');
      await expect(page.locator('.browse-view .ds-skeleton-line')).toHaveCount(0);
      expectStill(shape, await places());
      await shoot('3-loaded');
      const shifts = await page.evaluate(() => window.shifts);
      const total = shifts.reduce((sum, { value }) => sum + value, 0);
      console.log(`catalog ${width}: layout shift ${total.toFixed(4)}`);
      expect(total, JSON.stringify(shifts)).toBeLessThan(0.05);
    } finally {
      for (const gate of Object.values(gates)) gate.resolve();
    }
  });
}
