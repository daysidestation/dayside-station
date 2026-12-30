import { test, expect } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

for (const width of [360, 768, 1100, 1280, 1440]) {
  test(`Something for now keeps its position while Usual for today, late, fills at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem('media-app.first-use-done', 'done'));
    await page.routeWebSocket('**/*', () => {});
    const release = Promise.withResolvers();
    const last = Promise.withResolvers();
    const items = [{ id: 'plex:1', title: 'Sample film', type: 'movie', kind: 'item' }];
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      const reply = json => route.fulfill({ json });
      if (path.endsWith('/media/occasions')) {
        await release.promise;
        return reply({ occasions: [['early', 'agenda:early'], ['late', 'agenda:late']].map(([id, target]) => ({ id, name: id, mode: 'pick', kind: 'agenda', target })) });
      }
      if (path.endsWith('/list/agenda/late')) await last.promise;
      if (path.includes('/list/agenda/')) return reply({ items });
      if (path.endsWith('/media/suggestions')) return reply({ rows: [{ id: 'carry-on', items }] });
      if (path.endsWith('/media/picks')) return reply({ items });
      if (path.endsWith('/media/household/carry-on')) return reply({ nowOn: [], items: [] });
      return reply(shellAnswer(path));
    });
    try {
      await page.goto('/library');
      await expect(page.getByTestId('home-row-picks')).toBeVisible();
      const names = () => page.locator('[data-job]').evaluateAll((all) => all.map((el) => el.dataset.job));
      expect(await names()).toEqual(['Up next', 'Something for now', 'Usual for today']);
      const position = () => page.getByTestId('home-row-picks').evaluate(el => el.getBoundingClientRect().top);
      const top = await position();
      release.resolve();
      last.resolve();
      await expect(page.getByTestId('home-occasion-late')).toBeVisible();
      expect(await names()).toEqual(['Up next', 'Something for now', 'Usual for today']);
      expect(Math.abs(await position() - top)).toBeLessThanOrEqual(8);
    } finally {
      release.resolve();
      last.resolve();
    }
  });
}
