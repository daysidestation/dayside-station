import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

// Each page with its answers held back one after the other: the shape stands where the content will.
const svg = (w, h) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#365"/></svg>`);
const poster = svg(200, 300);
const cover = svg(200, 200);
const film = {
  title: 'Sample film', type: 'movie', duration: 6000, thumbnail: poster, art: { url: poster, shape: 'tall' },
  metadata: { type: 'movie', studio: 'Sample Studio', year: 2001, contentRating: 'PG', summary: 'A short account of what happens in the sample film, long enough to run over a line or two of the page. '.repeat(3) },
};
const songs = Array.from({ length: 9 }, (_, i) => ({ id: `plex:${20 + i}`, title: `Sample song ${i + 1}`, type: 'track', itemType: 'leaf', thumbnail: cover, art: { url: cover, shape: 'square' }, metadata: { type: 'track' } }));
const album = { title: 'Sample album', type: 'album', itemType: 'container', thumbnail: cover, art: { url: cover, shape: 'square' }, metadata: { type: 'album', year: 2001 } };

for (const width of [360, 1440]) {
  test.describe(`at ${width}px`, () => {
    test('an item keeps still while it is read, and while its saved place is', async ({ page }) => {
      const info = Promise.withResolvers();
      const place = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'item', width, url: '/library?view=detail&contentId=plex:1',
        answer: ({ pathname }) => {
          if (pathname.endsWith('/info/plex/1')) return info.promise;
          if (pathname.endsWith('/household/carry-on')) return place.promise;
          return undefined;
        },
      });
      await expect(page.getByTestId('detail-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const held = await probe.places(['[data-testid="detail-back"]', '.detail-art .art-frame', '.detail-title', '.detail-body']);
      info.resolve(film);
      await expect(page.getByTestId('detail-view')).toBeVisible();
      await probe.settle();
      probe.expectStill(held, await probe.places(Object.keys(held)));
      const drawn = await probe.places(['.detail-row-one', '[data-testid="detail-more"]', '.detail-body', '.detail-aside']);
      await probe.shoot('2-place-on-its-way');
      place.resolve({ items: [{ contentId: 'plex:1', playhead: 1560, duration: 6000, finished: false }] });
      await expect(page.getByTestId('detail-progress')).toBeVisible();
      await expect(page.getByTestId('detail-play-now')).toContainText('Resume');
      await probe.settle();
      await probe.shoot('3-loaded');
      probe.expectStill(drawn, await probe.places(Object.keys(drawn)));
      await probe.expectNoShift();
    });

    test("a collection's first rows arrive in the space held for them", async ({ page }) => {
      const rows = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'item-collection', width, url: '/library?view=detail&contentId=plex:2',
        answer: ({ pathname }) => {
          if (pathname.endsWith('/info/plex/2')) return album;
          if (pathname.includes('/list/plex/2')) return rows.promise;
          return undefined;
        },
      });
      await expect(page.getByTestId('detail-contents-slot')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.detail-contents', '.detail-contents__list > :nth-child(1)', '.detail-contents__list > :nth-child(5)'];
      const held = await probe.places(marks);
      rows.resolve({ items: songs, total: 9 });
      await expect(page.getByTestId('detail-contents-row-plex:20')).toBeVisible();
      await probe.shoot('2-loaded');
      probe.expectStill(held, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('History keeps still while it is read', async ({ page }) => {
      const history = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'history', width, url: '/library?view=history',
        answer: ({ pathname }) => (pathname.endsWith('/household/history') ? history.promise : undefined),
      });
      await expect(page.getByTestId('history-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.history-title', '.history-day-head', '.history-day-title', '.history-sitting:nth-child(1) .history-picture', '.history-sitting:nth-child(3)', ...(width > 1100 ? ['.history-pane-head'] : [])];
      const held = await probe.places(marks);
      const at = (minute) => new Date(Date.now() - minute * 60_000).toISOString();
      history.resolve({ sittings: songs.slice(0, 8).map((song, i) => ({
        id: `s${i}`, deviceId: 'test-tv', kind: 'media', startedAt: at(i + 1), lastStartedAt: at(i + 1), count: 1, items: [{ ...song, contentId: song.id, startedAt: at(i + 1) }],
      })) });
      await expect(page.getByTestId('history-sitting-0')).toBeVisible();
      await probe.shoot('2-loaded');
      probe.expectStill(held, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('the first visit keeps still while its code and its fonts arrive', async ({ page }) => {
      const probe = await openHeld(page, {
        name: 'first-visit', width, url: '/library?view=browse', slowCode: 250,
        answer: async ({ pathname }) => {
          if (!pathname.includes('/api/v1/list')) return undefined;
          if (pathname.replace(/\/$/, '').endsWith('/list')) return { items: ['plex', 'abs', 'komga'].map((id) => ({ id: `${id}:`, title: id, itemType: 'container' })), total: 3 };
          return { items: ['Movies', 'TV Shows', 'Music'].map((title, i) => ({ id: `plex:library/sections/${i}/all`, title, type: ['movie', 'show', 'artist'][i], itemType: 'container', sourceType: 'librarySection' })), total: 3 };
        },
      });
      await expect(page.getByTestId('browse-group-films')).toBeVisible({ timeout: 60_000 });
      await page.evaluate(() => document.fonts.ready);
      await probe.settle();
      await probe.shoot('1-loaded');
      await probe.expectNoShift();
    });
  });
}
