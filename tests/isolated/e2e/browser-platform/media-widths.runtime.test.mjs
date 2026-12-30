// On either side of the one structural switch (768 px, tab bar to rail) nothing at the top of a page leaps as the window
// is drawn wider or narrower. The widths where something gains a neighbour stand in media-app.md, "Widths".
import { expect, test } from '@playwright/test';
import { serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

const PAGES = [
  ['Today', '/library', '.home-title, [data-job], [data-job]:first-child .home-row-title'],
  ['Today, a section opened', '/library/today/up-next', '.home-row-title, .home-grid-lead'],
  ['the Catalog', '/library/catalog', '.catalog-view__title, .catalog-group'],
  ['a library', '/library/catalog/movies', 'h1, .browse-top, .browse-list'],
  ['Devices', '/library/devices', '.fleet-title, .fleet-heading'],
  ['History', '/library/history', 'h1, .history-day-head, .history-sitting'],
];
// On a phone a row of controls may take a second line: 44 px and its gap, no more.
const leapAt = (width) => (width >= 768 ? 40 : 52);
const FILMS = Array.from({ length: 60 }, (_, i) => ({ id: `plex:9${i}`, title: `Sample film ${i}`, type: 'movie', itemType: 'leaf', year: 1960 + i, art: { shape: 'tall' } }));
const SHELF = { shelf: { key: 'movies', title: 'Movies', kind: 'film', from: ['plex:6'] }, panels: [{ key: 'all', title: 'All', count: 60 }, { key: 'genres', title: 'Genres', count: 20 }], panel: 'all', items: FILMS, total: 60 };

for (const [widest, narrowest] of [[1600, 770], [760, 360]]) for (const [name, address, marks] of PAGES) {
  test(`${name}: no leap between two windows 10 px apart, from ${narrowest} to ${widest} px`, async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: widest, height: 900 });
    await serveHousehold(page, baseURL, { signedIn: true, playing: false, answerOrder: 'planned' });
    await page.route('**/api/v1/library/shelf/movies**', (route) => route.fulfill({ json: SHELF }));
    await page.goto(address);
    await expect(page.locator('.media-canvas').locator(marks.split(',').at(-1)).first()).toBeVisible();
    await page.waitForTimeout(1500);
    const leaps = [];
    let before = null;
    for (let width = widest; width >= narrowest; width -= 10) {
      await page.setViewportSize({ width, height: 900 });
      const now = await page.evaluate(async (selectors) => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const canvas = document.querySelector('.media-canvas');
        const at = selectors.map((selector) => {
          const box = canvas.querySelector(selector)?.getBoundingClientRect();
          return box && { x: box.x, y: box.y + canvas.scrollTop };
        });
        return { at, wide: canvas.scrollWidth - canvas.clientWidth };
      }, marks.split(',').map((mark) => mark.trim()));
      if (now.wide > 0) leaps.push(`${width}: ${now.wide} px too wide`);
      if (!now.at.every(Boolean)) leaps.push(`${width}: something is gone`);
      now.at.forEach((spot, i) => {
        const was = before?.at[i];
        if (!was || !spot) return;
        for (const axis of ['x', 'y']) {
          const by = Math.round(spot[axis] - was[axis]);
          if (Math.abs(by) >= leapAt(width)) leaps.push(`${width}: ${marks.split(',')[i].trim()} ${axis} ${by}`);
        }
      });
      before = now;
    }
    expect(leaps).toEqual([]);
  });
}
