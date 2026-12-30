import { test, expect } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

for (const width of [360, 768, 1100, 1280, 1440]) {
  test(`Something for now keeps its position while Occasions fills at ${width}px`, async ({ page }) => {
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
      const position = () => page.getByTestId('home-row-picks').evaluate(el => el.getBoundingClientRect().top);
      const top = await position();
      release.resolve();
      await expect(page.getByTestId('home-occasion-early')).toBeVisible();
      expect(Math.abs(await position() - top)).toBeLessThanOrEqual(8);
      last.resolve();
      await expect(page.getByTestId('home-occasion-late')).toBeVisible();
      expect(Math.abs(await position() - top)).toBeLessThanOrEqual(8);
    } finally {
      release.resolve();
      last.resolve();
    }
  });
}

for (const width of [360, 1440]) {
  for (const before of [false, true]) {
    test(`Playing now takes room only after a visit that had it (${before}) at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(had => {
        localStorage.setItem('media-app.first-use-done', 'done');
        if (had) localStorage.setItem('media.home.now-on', '1');
      }, before);
      await page.routeWebSocket('**/*', () => {});
      const answer = Promise.withResolvers();
      const items = [{ id: 'plex:1', title: 'Sample film', type: 'movie', kind: 'item' }];
      await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        const reply = json => route.fulfill({ json });
        if (path.endsWith('/media/household/carry-on')) {
          await answer.promise;
          return reply({ nowOn: [], items: [] });
        }
        if (path.endsWith('/media/occasions')) return reply({ occasions: [] });
        if (path.endsWith('/media/suggestions')) return reply({ rows: [{ id: 'carry-on', items }] });
        if (path.endsWith('/media/picks')) return reply({ items });
        return reply(shellAnswer(path));
      });
      try {
        await page.goto('/library');
        await expect(page.getByTestId('home-row-carry-on')).toBeVisible();
        const now = page.locator('[data-job="Playing now"]');
        const carry = () => page.getByTestId('home-carry-on-region').evaluate(el => el.getBoundingClientRect().top);
        const top = await carry();
        if (before) await expect(now).toBeVisible();
        else await expect(now).toBeHidden();
        answer.resolve();
        await expect.poll(() => page.evaluate(() => localStorage.getItem('media.home.now-on'))).toBe('0');
        expect(Math.abs(await carry() - top)).toBeLessThanOrEqual(8);
        if (!before) await expect(now).toBeHidden();
      } finally {
        answer.resolve();
      }
    });
  }
}
