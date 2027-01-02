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

// Today as an earlier visit drew it: films, with their posters.
const posters = (rows, lead = 'tall', context = false) => ({ lead, rows, frame: 'tall', context, lines: 1 });
const visited = { 'media.home.shapes': JSON.stringify({ 'carry-on': posters(4), picks: posters(5, null), 'picks/all': posters(6, 'tall', true) }) };

function historyCompletions(page) {
  const events = [];
  page.on('console', message => {
    const match = message.text().match(/^\[Logger\] ui\.loading\.complete (.*)$/);
    if (!match) return;
    const event = JSON.parse(match[1]);
    if (event.componentId === 'PlayedEarlier') events.push(event);
  });
  return events;
}

for (const width of [360, 1440]) {
  test.describe(`at ${width}px`, () => {
    test('an item keeps still while it is read, and while its saved place is', async ({ page }) => {
      const info = Promise.withResolvers();
      const place = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'item', width, url: '/library/item/plex:1',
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
        name: 'item-collection', width, url: '/library/item/plex:2',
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
        name: 'history', width, url: '/library/history',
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

    test('a device page holds the player, the queue and what played earlier until the device has answered', async ({ page }) => {
      const earlier = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'device', width, url: '/library/devices/den',
        answer: ({ pathname }) => {
          if (pathname.endsWith('/device/config')) return { devices: { den: { name: 'Den TV', fleet: true } } };
          if (pathname.endsWith('/played-earlier')) return earlier.promise;
          return undefined;
        },
      });
      await expect(page.getByTestId('peek-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.peek-title', '.np-art', '.peek-item-title', '.np-seek-track', '.np-icon-btn--primary', '.queue-title', '.queue-item:nth-child(4)'];
      const held = await probe.places(marks);
      // Whether what played earlier stands beside the player or under it is known with the answer, not before.
      await expect(page.locator('.played-earlier-title')).toHaveCount(0);
      await probe.connected();
      const items = songs.slice(0, 5).map((song, i) => ({ queueItemId: `q${i}`, contentId: song.id, title: song.title, format: 'audio', duration: 200, thumbnail: cover }));
      probe.report('den', { sessionId: 'den', state: 'playing', position: 12, currentItem: { ...items[0], artist: 'Sample artist' }, queue: { items, currentIndex: 0, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', volume: 50, playbackRate: 1 }, controls: { sleepTimer: null, countdown: null, endOfQueue: 'stop' } });
      await expect(page.getByTestId('peek-item-title')).toHaveText('Sample song 1');
      await probe.shoot('2-playing');
      const now = await probe.places([...marks, ...(width > 767 ? ['.played-earlier-title'] : [])]);
      probe.expectStill(held, now);
      earlier.resolve({ items: songs.map((song, i) => ({ ...song, contentId: song.id, startedAt: new Date(Date.now() - (i + 1) * 60_000).toISOString() })) });
      await probe.settle();
      await probe.shoot('3-loaded');
      probe.expectStill(now, await probe.places(Object.keys(now)));
      await probe.expectNoShift();
    });

    test('Played earlier keeps history controls still through exhausted refresh and Retry', async ({ page }) => {
      const events = historyCompletions(page);
      const reads = [];
      const probe = await openHeld(page, {
        name: 'played-earlier-refresh', width, url: '/library/devices/here',
        answer: ({ pathname }) => {
          if (!pathname.endsWith('/played-earlier')) return;
          const read = Promise.withResolvers();
          reads.push(read);
          return read.promise;
        },
      });
      const items = Array.from({ length: 10 }, (_, i) => ({
        ...songs[0], contentId: 'plex:' + i, title: 'Earlier ' + i, startedAt: new Date(Date.now() - i * 60000).toISOString(),
      }));
      const history = page.getByTestId('played-earlier');
      await expect(history.locator('.ds-slot--loading')).toBeVisible();
      await expect.poll(() => reads.length).toBe(1);
      await probe.settle();
      reads[0].resolve({ items });
      await expect(history.getByText('Earlier 9', { exact: true })).toBeVisible();

      // Return to a warm cache so the real revalidation and backoff run.
      await page.getByTestId('np-empty-browse').click();
      await expect(history).toHaveCount(0);
      await page.goBack();
      await expect.poll(() => reads.length).toBe(2);
      await expect(history.getByTestId('played-earlier-more')).toBeVisible();
      await probe.settle();
      const anchors = ['.now-playing-title', '.queue-empty', '[data-testid="np-empty-browse"]',
        '.played-earlier-title', '[data-testid="played-earlier-more"]',
        ...items.flatMap((_, i) => ['play', 'more'].map(action => `[data-testid="played-earlier-${i}-${action}"]`))];
      const before = await probe.places(anchors);
      const controls = await history.locator('button').elementHandles();
      expect(controls).toHaveLength(items.length * 2 + 1);
      await page.evaluate(() => { window.shifts = []; });
      const retained = async () => {
        await expect(history.locator('.ds-slot--loading')).toHaveCount(0);
        await expect(history.locator('.played-earlier-row')).toHaveCount(items.length);
        await expect(history.locator('.played-earlier-row button:enabled')).toHaveCount(items.length * 2);
        expect(await page.evaluate(nodes => nodes.every(node => node.isConnected && !node.disabled), controls)).toBe(true);
        probe.expectStill(before, await probe.places(anchors));
      };
      for (let attempt = 1; attempt <= 3; attempt++) {
        await expect.poll(() => reads.length).toBe(attempt + 1);
        await expect(history.getByRole('status')).toHaveCount(0);
        await retained();
        reads[attempt].resolve(Response.json({ error: 'History unavailable' }, { status: 503 }));
      }
      await expect(history.getByRole('status')).toContainText('Couldn’t refresh what played here');
      await probe.settle();
      await retained();
      const retry = history.getByRole('button', { name: 'Retry' });
      await retry.evaluate(button => button.focus({ preventScroll: true }));
      await page.keyboard.press('Enter');
      await expect.poll(() => reads.length).toBe(5);
      await expect(retry).toHaveCount(0);
      await probe.settle();
      await retained();
      reads[4].resolve({ items: items.map(row => ({ ...row, title: 'Updated ' + row.title })) });
      await expect(history.getByText('Updated Earlier 9', { exact: true })).toBeVisible();
      await probe.settle();
      await retained();
      await expect(history.getByRole('status')).toHaveCount(0);
      expect(reads).toHaveLength(5);
      await probe.expectNoShift();
      console.log(JSON.stringify({ width, before, events }));
      expect(events.map(e => [e.waitType, e.outcome])).toEqual([['api', 'loaded'], ['refresh', 'failed'], ['refresh', 'loaded']]);
      expect(events[0].visibleMs).toBeGreaterThan(0);
      expect(events[1].elapsedMs).toBeGreaterThanOrEqual(4000);
      expect(events.slice(1).every(e => e.visibleMs === 0)).toBe(true);
      expect(events.every(e => e.regionId === 'PlayedEarlier' && !e.missing)).toBe(true);
      expect(new Set(events.map(e => e.waitId)).size).toBe(events.length);
    });

    test('Played earlier retires the shorter page on refusal without moving the player', async ({ page }) => {
      const events = historyCompletions(page);
      const history = Promise.withResolvers();
      const more = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'played-earlier-denial', width, url: '/library/devices/den',
        answer: ({ pathname, searchParams }) => {
          if (pathname.endsWith('/device/config')) return { devices: { den: { name: 'Den TV', fleet: true } } };
          if (pathname.endsWith('/played-earlier')) return searchParams.get('limit') === '10' ? history.promise : more.promise;
        },
      });
      await expect(page.getByTestId('peek-loading')).toBeVisible();
      await probe.connected();
      const items = songs.slice(0, 3).map((song, i) => ({ queueItemId: 'q' + i, contentId: song.id, title: song.title, format: 'audio', duration: 200, thumbnail: cover }));
      probe.report('den', { sessionId: 'den', state: 'playing', position: 12, currentItem: items[0], queue: { items, currentIndex: 0, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', volume: 50, playbackRate: 1 } });
      await expect(page.getByTestId('peek-item-title')).toHaveText('Sample song 1');
      const toggle = page.getByTestId('peek-history-toggle');
      if (await toggle.isVisible()) await toggle.click();
      const region = page.getByTestId('played-earlier');
      await expect(region.locator('.ds-slot--loading')).toBeVisible();
      await probe.settle();
      const anchors = ['.peek-title', '.peek-item-title', '.queue-title', width === 360 ? '.peek-history-toggle' : '.played-earlier-title'];
      await expect(page.locator('.ds-slot--loading [aria-hidden=true] :is(button:enabled,input:enabled,a[href],[tabindex="0"])')).toHaveCount(0);
      const before = await probe.places(anchors);
      await page.evaluate(() => { window.shifts = []; });
      history.resolve({ items: Array.from({ length: 10 }, (_, i) => ({ ...songs[0], contentId: 'plex:' + i, title: 'Earlier ' + i, startedAt: new Date(Date.now() - i * 60000).toISOString() })) });
      const first = region.getByRole('button', { name: 'Open Earlier 0' });
      await expect(first).toBeVisible();
      probe.expectStill(before, await probe.places(anchors));
      await region.getByRole('button', { name: 'Show more' }).evaluate(button => button.click());
      await expect(first).toBeVisible();
      more.resolve({ status: 403 });
      await expect(region.getByRole('alert')).toBeVisible();
      await expect(first).toHaveCount(0);
      await expect(region.locator('button')).toHaveCount(0);
      await probe.settle();
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
      console.log(JSON.stringify({ width, before, after, events }));
      await probe.expectNoShift();
      expect(events.some(e => e.waitType === 'api' && e.outcome === 'loaded' && e.visibleMs > 0)).toBe(true);
      expect(events.every(e => !e.missing)).toBe(true);
      expect(new Set(events.map(e => e.waitId)).size).toBe(events.length);
      await expect.poll(() => events.filter(e => e.waitType === 'refresh').map(e => e.outcome)).toEqual(['failed']);
    });

    test('a device that had nothing on last time waits in the layout it had', async ({ page }) => {
      const probe = await openHeld(page, {
        name: 'device-idle', width, url: '/library/devices/den', saved: { 'media.device.idle': '["den"]' },
        answer: ({ pathname }) => {
          if (pathname.endsWith('/device/config')) return { devices: { den: { name: 'Den TV', fleet: true } } };
          if (pathname.endsWith('/played-earlier')) return { items: songs.map((song, i) => ({ ...song, contentId: song.id, startedAt: new Date(Date.now() - (i + 1) * 60_000).toISOString() })) };
          return undefined;
        },
      });
      await expect(page.getByTestId('peek-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.peek-title', '.np-art', '.np-bar-nothing', ...(width > 767 ? ['.played-earlier-title', '.played-earlier-row:nth-child(4)'] : [])];
      const held = await probe.places(marks);
      await probe.connected();
      probe.report('den', { sessionId: 'den', state: 'idle', position: 0, currentItem: null, queue: { items: [], currentIndex: 0, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', volume: 50, playbackRate: 1 } });
      await expect(page.getByTestId('peek-loading')).toHaveCount(0);
      await probe.settle();
      await probe.shoot('2-loaded');
      probe.expectStill(held, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('Now playing with nothing on holds the space of what played last', async ({ page }) => {
      const earlier = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'now-playing', width, url: '/library/devices/here',
        answer: ({ pathname }) => (pathname.endsWith('/played-earlier') ? earlier.promise : undefined),
      });
      await expect(page.getByTestId('played-earlier-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.now-playing-title', '.queue-empty', '[data-testid="np-empty-browse"]', '.played-earlier-title', '.played-earlier-row:nth-child(4)'];
      const held = await probe.places(marks);
      earlier.resolve({ items: songs.map((song, i) => ({ ...song, contentId: song.id, startedAt: new Date(Date.now() - (i + 1) * 60_000).toISOString() })) });
      await expect(page.getByTestId('played-earlier-0')).toBeVisible();
      await probe.settle();
      await probe.shoot('2-loaded');
      probe.expectStill(held, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('Today keeps still while its sections arrive one after the other', async ({ page }) => {
      const held = Object.fromEntries(['suggestions', 'picks', 'occasions', 'mornings'].map((id) => [id, Promise.withResolvers()]));
      const probe = await openHeld(page, {
        name: 'today', width, url: '/library', saved: visited,
        answer: ({ pathname }) => {
          const id = Object.keys(held).find((key) => pathname.endsWith(`/media/${key}`));
          if (id) return held[id].promise;
          if (pathname.endsWith('/queue/program/mornings')) return held.mornings.promise;
          if (pathname.endsWith('/household/carry-on')) return { nowOn: [], items: [] };
          if (pathname.includes('/list/agenda/')) return { items: [{ id: 'plex:1', title: 'Sample film', type: 'movie' }] };
          return undefined;
        },
      });
      await expect(page.locator('[data-job="Up next"][data-outcome="loading"]')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const films = Array.from({ length: 8 }, (_, i) => ({ id: `plex:${50 + i}`, kind: 'item', type: 'movie', title: `Sample film ${i + 1}`, thumbnail: poster, art: { url: poster, shape: 'tall' }, playhead: 600, duration: 3000, percent: 20, reason: 'unfinished' }));
      const marks = ['[data-testid="home-carry-on-region"] .home-row-title', '[data-testid="home-carry-on-region"] .home-line-rows > :nth-child(3)', '[data-testid="home-picks-region"] .home-row-title', '[data-testid="home-picks-region"] .home-line-cell:nth-child(4)', '[data-testid="home-occasions-region"] .home-row-title'];
      const at = await probe.places(marks);
      held.suggestions.resolve({ rows: [{ id: 'carry-on', title: 'Up next', items: films }] });
      await expect(page.getByTestId('home-row-carry-on')).toBeVisible();
      await probe.settle();
      probe.expectStill(at, await probe.places(marks));
      held.picks.resolve({ date: '2026-12-01', items: films.map((film, i) => ({ ...film, id: `plex:${70 + i}`, reason: { code: 'unwatched', text: 'Not watched yet' } })) });
      held.occasions.resolve({ occasions: [{ id: 'mornings', name: 'Mornings', mode: 'start', kind: 'program', target: 'program:mornings', usualScreen: 'fleet:den' },
        ...[['middle', 'agenda:middle'], ['late', 'agenda:late']].map(([id, target]) => ({ id, name: id, mode: 'pick', kind: 'agenda', target }))] });
      await expect(page.getByTestId('home-row-picks')).toBeVisible();
      // The first list is slow: its row stands, the others are filled.
      await expect(page.getByTestId('home-occasion-late')).toContainText('This week');
      await probe.settle();
      await probe.shoot('2-one-slow');
      probe.expectStill(at, await probe.places(marks));
      marks.push('[data-testid="home-occasion-mornings"]', '[data-testid="home-occasion-middle"]', '[data-testid="home-occasion-late"]', '[data-testid="home-occasion-mornings"] button');
      const rows = await probe.places(marks);
      held.mornings.resolve({ items: [{ id: 'plex:9', title: 'A chapter with a title far longer than the row it is shown in, on any width of window', thumbnail: poster }], whole: { count: 1400, totalDuration: 3_260_000, thumbnail: poster } });
      await expect(page.getByTestId('home-occasion-mornings')).toContainText('1400 items');
      await probe.settle();
      await probe.shoot('3-loaded');
      probe.expectStill(rows, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('See all keeps still while its section is read', async ({ page }) => {
      const picks = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'see-all', width, url: '/library/today/for-now', saved: visited,
        answer: ({ pathname }) => (pathname.endsWith('/media/picks') ? picks.promise : undefined),
      });
      await expect(page.getByTestId('home-grid-picks-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.home-grid-lead', '.home-grid-rows > :nth-child(1)', '.home-grid-rows > :nth-child(4)'];
      const at = await probe.places(marks);
      picks.resolve({ date: '2026-12-01', items: Array.from({ length: 7 }, (_, i) => ({ id: `plex:${70 + i}`, kind: 'item', type: 'movie', title: `Sample film ${i + 1}`, thumbnail: poster, art: { url: poster, shape: 'tall' }, reason: { code: 'unwatched', text: 'Not watched yet' } })) });
      await expect(page.getByTestId('home-grid-picks-loaded')).toBeVisible();
      await probe.settle();
      await probe.shoot('2-loaded');
      probe.expectStill(at, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('a library keeps still while its letters, its latest arrivals and its rows are read', async ({ page }) => {
      const list = Promise.withResolvers();
      const recent = Promise.withResolvers();
      const letters = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'library', width, url: '/library/catalog/plex/library/sections/6/all',
        answer: ({ pathname }) => {
          if (pathname.includes('/info/plex/library')) return { id: 'plex:library/sections/6/all', title: 'Movies', type: 'movie', itemType: 'container', metadata: { type: 'movie', category: 'container' } };
          if (pathname.includes('firstCharacter')) return letters.promise;
          if (pathname.includes('recentlyAdded')) return recent.promise;
          if (pathname.includes('/list/plex/library/sections/6/all')) return list.promise;
          return undefined;
        },
      });
      await expect(page.getByTestId('browse-view-loading')).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.browse-recent .browse-section-title', '.browse-recent .browse-row:nth-child(3)', '.browse-all .browse-section-title', '.browse-all .browse-row--item', '.browse-all .browse-list--covers'];
      const at = await probe.places(marks);
      const row = (i, extra) => ({ id: `plex:${300 + i}`, title: `Sample film ${i}`, type: 'movie', itemType: 'leaf', duration: 5400, thumbnail: poster, art: { url: poster, shape: 'tall' }, episodeDescription: 'What happens in the film, said in a sentence that runs a little longer than the line it stands on so that it wraps to a second line of the row.', ...extra });
      list.resolve({ items: Array.from({ length: 50 }, (_, i) => row(i)), total: 97 });
      await expect(page.getByTestId('browse-row-plex:300')).toBeVisible();
      await probe.settle();
      await probe.shoot('2-rows');
      probe.expectStill(at, await probe.places(marks));
      recent.resolve({ items: Array.from({ length: 14 }, (_, i) => i).map((i) => row(100 + i)), total: 97 });
      letters.resolve({ items: ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => ({ id: `plex:library/sections/6/firstCharacter/${letter}`, title: letter, size: 3, itemType: 'container' })), total: 27 });
      await expect(page.getByTestId(width > 1100 ? 'browse-letters' : 'browse-letters-open')).toBeVisible();
      await expect(page.getByTestId('browse-recent')).toBeVisible();
      await probe.settle();
      await probe.shoot('3-loaded');
      probe.expectStill(at, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('the house settings keep still while they are read', async ({ page }) => {
      const runs = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'routines', width, url: '/library/settings/started-by-itself',
        answer: ({ pathname }) => {
          if (pathname.endsWith('/routines/history')) return runs.promise;
          if (pathname.endsWith('/routines/flags')) return { items: [] };
          return undefined;
        },
      });
      await expect(page.locator('.routines-run').first()).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.routines-history-head', '.routines-run:nth-child(1)', '.routines-run:nth-child(5)', ...(width > 1000 ? ['.routines-summary h2, .routines-summary > div:first-child', '.routines-summary-row'] : [])];
      const at = await probe.places(marks);
      runs.resolve({ items: Array.from({ length: 12 }, (_, i) => ({ at: new Date(Date.now() - (i + 1) * 60_000).toISOString(), routine: { id: `r${i % 4}`, name: `Sample routine ${(i % 4) + 1}` }, deviceId: 'fleet:den', screenName: 'Den TV', outcome: 'started', played: { title: 'Sample song' } })) });
      await expect(page.getByTestId('routine-history-list')).toBeVisible();
      await probe.settle();
      await probe.shoot('2-loaded');
      probe.expectStill(at, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('the list of devices keeps still while it is read', async ({ page }) => {
      const list = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'devices-admin', width, url: '/library/settings/devices',
        answer: ({ pathname }) => (pathname.endsWith('/media/screens') ? list.promise : undefined),
      });
      await expect(page.getByTestId('screen-admin-list').locator('.screens-row').first()).toBeVisible();
      await probe.settle();
      await probe.shoot('1-shape');
      const marks = ['.screens-group-head', '.screens-main .screens-row:nth-child(1)', '.screens-main .screens-row:nth-child(6)'];
      const at = await probe.places(marks);
      list.resolve({ screens: Array.from({ length: 8 }, (_, i) => ({ id: `fleet:d${i}`, name: `Sample device ${i + 1}`, room: 'Den', kind: 'screen', online: i < 3, lastSeen: new Date(Date.now() - i * 60_000).toISOString(), aliases: [] })), notSeenLately: [], retired: [], unnamed: [], roomAdjacency: {} });
      await expect(page.getByTestId('screen-admin-count')).toContainText('8 devices');
      await probe.settle();
      await probe.shoot('2-loaded');
      probe.expectStill(at, await probe.places(marks));
      await probe.expectNoShift();
    });

    test('the first visit keeps still while its code and its fonts arrive', async ({ page }) => {
      const fonts = Promise.withResolvers();
      const probe = await openHeld(page, {
        name: 'first-visit', width, url: '/library/catalog', slowCode: 250, fonts: fonts.promise,
        answer: async ({ pathname }) => {
          if (!pathname.replace(/\/$/, '').endsWith('/api/v1/library')) return undefined;
          const shelf = (key, title, at) => ({ key, title, kind: null, count: 120, covers: [], from: [`plex:${at}`] });
          return { groups: [{ title: 'Watch', shelves: [shelf('films', 'Films', 1), shelf('series', 'Series', 2)] }, { title: 'Listen', shelves: [shelf('music', 'Music', 3)] }] };
        },
      });
      await expect(page.getByTestId('catalog-shelf-films')).toBeVisible({ timeout: 60_000 });
      fonts.resolve();
      await page.waitForTimeout(300);
      await page.evaluate(() => document.fonts.ready);
      await probe.settle();
      await probe.shoot('1-loaded');
      await probe.expectNoShift();
    });
  });
}
