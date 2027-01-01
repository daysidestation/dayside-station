import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const item = { id: 'plex:42', title: 'Sample item', album: 'Sample collection', duration: 100,
  mediaUrl: '/api/mock-muted', image: '/api/mock-cover' };
const full = { items: [item], info: { title: 'Sample collection' } };
const routes = [
  ['AlbumDetail', 'music/88', '.piano-album-detail__tracks', '.piano-track-list__title'],
  ['MusicPlayerRoute', 'music/88/play', '.piano-music-slot', '.piano-music-player__title'],
  ['KaraokeBrowser', 'playalong', '.piano-karaoke', '.piano-karaoke__card'],
  ['KaraokePlayerRoute', 'playalong/plex:42', '.piano-song-slot', '.piano-singalong-chrome'],
  ['LecturePlayerRoute', 'videos/88/plex:42', '.piano-lecture-slot', '.piano-video-chrome'],
];

async function open(page, width, [owner, path, selector, loaded], replies) {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' &&
    route.request().resourceType() !== 'media' ? route.continue() : route.abort());
  await page.route('**/playback-*.js', async route => {
    if (await replies.code === 'fail') return route.fulfill({ status: 503, body: '' });
    // Keep Vite's generated namespace exports. Replace only the player so no media starts.
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace(/(PlayerOverlayLoading:[\w$]+,default:)[\w$]+/, '$1function Stub(){return "Player ready"}');
    expect(body !== source, 'Vite player export was replaced').toBe(true);
    await route.fulfill({ response, body });
  });
  const events = [];
  page.on('console', message => {
    const fields = message.text().split('[Logger] ui.loading.complete ')[1];
    if (!fields) return;
    const data = JSON.parse(fields);
    if (![owner, 'PianoPlayerCode', 'PianoVideoChrome'].includes(data.componentId)) return;
    events.push(data);
    console.log(JSON.stringify({ event: 'ui.loading.complete', data }));
  });
  await page.addInitScript(() => {
    const ids = new WeakMap();
    let next = 0;
    window.positions = () => {
      const result = {};
      for (const el of document.querySelectorAll('body *')) {
        const { left, top, width, height } = el.getBoundingClientRect();
        if (!width || !height || top + height <= 0 || top >= innerHeight || left >= innerWidth || left + width <= 0 ||
          !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (!ids.has(el)) ids.set(el, ++next);
        result[ids.get(el)] = { left, top, name: el.tagName + '.' + el.getAttribute('class') };
      }
      return result;
    };
  });
  const probe = await openHeld(page, { name: owner, width, url: '/piano/sample/' + path,
    answer: async ({ pathname: p, searchParams }) => {
      if (p.endsWith('/auth/context')) return { needsSetup: false, householdId: 'test', user: { sub: 'sample', hid: 'test' },
        browserAccess: { signedIn: true, apps: ['piano'] } };
      if (p.endsWith('/list/plex/92')) return replies.engagement;
      if (p.endsWith('/list/plex/91')) return replies.policy;
      if (p.endsWith('/display-config')) return { parsed: { pianos: {
        sample: { label: 'Sample', videos: replies.videos, playalong: { plexShow: '88' }, music: { collection: '88' } }, other: { label: 'Other' },
      } } };
      if (p.endsWith('/piano/users')) return { users: [{ id: 'sample', name: 'Sample' }, { id: 'other', name: 'Other' }] };
      if (owner === 'LecturePlayerRoute' && searchParams.get('userId') === 'guest' && p.endsWith('/playable')) {
        // Resolve the provisional guest read after profile selection, including on a fast visit.
        await page.locator('.piano-chrome__username', { hasText: 'Sample' }).waitFor();
      }
      if (p.endsWith('/playable') || p.includes('/queue/')) return replies.read(p, searchParams);
    },
  });
  const region = page.locator(selector);
  await expect(region).toBeVisible();
  // Freeze the deliberate six-second keepalive animation, measuring its layout too.
  await page.addStyleTag({ content: '.piano-keepalive-crawl { animation-play-state: paused !important }' });
  const snapshot = async () => {
    await probe.settle();
    return page.evaluate(() => window.positions());
  };
  const anchors = ['.piano-chrome__user', '.piano-chrome__right', selector];
  if (owner === 'KaraokeBrowser') anchors.push('.piano-karaoke__toolbar', '.piano-karaoke__tab');
  const before = await snapshot();
  const baseline = await probe.places(anchors);
  async function still(from = before) {
    const after = await snapshot();
    probe.expectStill(baseline, await probe.places(anchors));
    let movement = 0;
    for (const [id, box] of Object.entries(from)) {
      if (!after[id]) continue;
      const offset = Math.max(Math.abs(box.left - after[id].left), Math.abs(box.top - after[id].top));
      expect(offset, box.name).toBeLessThanOrEqual(8);
      movement = Math.max(movement, offset);
    }
    console.log(owner, width, 'movement', movement);
    return after;
  }
  return { region, snapshot, result: page.locator('.ds-slot--loaded ' + loaded).first(), events, still, probe };
}

for (const width of [360, 1440]) {
  for (const route of routes) for (const mode of ['retry', 'empty', 'fast']) {
    const [owner] = route;
    test(owner + ' ' + mode + ' ' + width, async ({ page }) => {
      const first = Promise.withResolvers();
      const code = Promise.withResolvers();
      const secondary = ['LecturePlayerRoute', 'KaraokePlayerRoute'].includes(owner);
      const replies = { read: () => mode === 'fast' ? full : first.promise, code: mode === 'retry' ? code.promise : null };
      const { region, result, events, still, probe } = await open(page, width, route, replies);
      const outcomes = () => events.filter(e => e.componentId === owner && e.outcome !== 'cancelled').map(e => e.outcome);
      if (mode !== 'fast') {
        await expect(region.locator('.ds-skeleton').first()).toBeVisible();
        await expect(region.locator('[aria-hidden="true"] :is(button:enabled,input:enabled,a[href],[tabindex="0"])')).toHaveCount(0);
        if (mode === 'retry') {
          first.resolve({ status: 503 });
          await expect(region.getByRole('alert')).toBeVisible();
          await still();
          const again = Promise.withResolvers();
          replies.read = () => again.promise;
          await region.getByRole('button', { name: 'Retry' }).press('Enter');
          await expect(region.locator('.ds-slot--loading').or(region.and(page.locator('.ds-slot--loading')))).toBeFocused();
          await still();
          again.resolve(full);
        } else first.resolve({ items: [] });
      }
      if (mode === 'empty') await expect(region.locator('.ds-slot--empty').or(region.and(page.locator('.ds-slot--empty')))).toBeVisible();
      else await expect(result).toBeVisible();
      if (mode === 'retry' && secondary) {
        await expect(region.locator('.ds-skeleton')).toBeVisible();
        const controls = await still();
        code.resolve();
        await expect(region.getByText('Player ready')).toBeVisible();
        await still(controls);
        expect(events.filter(e => e.waitType === 'code').map(e => e.outcome)).toEqual(['loaded']);
      }
      await still();
      await probe.expectNoShift();
      expect(outcomes()).toEqual(mode === 'retry' ? ['failed', 'loaded'] : [mode === 'empty' ? 'empty' : 'loaded']);
      expect(events.every(e => !e.missing)).toBe(true);
      if (mode === 'fast') expect(events.at(-1).visibleMs).toBe(0);
      else expect(events.at(-1).visibleMs).toBeGreaterThan(0);
    });
  }
}

async function navigate(page, path) {
  await page.evaluate(next => {
    history.pushState({}, '', '/piano/sample/' + next);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

for (const width of [360, 1440]) {
  for (const route of [routes[0], routes[1], routes[4]]) test(route[0] + ' reused route ' + width, async ({ page }) => {
    const late = Promise.withResolvers();
    const asked = Promise.withResolvers();
    const current = Promise.withResolvers();
    const replies = { read: p => {
      if (p.includes('89')) { asked.resolve(); return late.promise; }
      return p.includes('90') ? current.promise : full;
    } };
    const { region, result, events, probe, still, snapshot } = await open(page, width, route, replies);
    await expect(result).toBeVisible();
    await navigate(page, route[1].replace('88', '89'));
    await asked.promise;
    await expect(region.locator('.ds-skeleton').first()).toBeVisible();
    await expect(page.getByText('Sample item', { exact: true })).toHaveCount(0);
    await navigate(page, route[1].replace('88', '90'));
    const held = await snapshot();
    current.resolve({ items: [] });
    await expect(region.getByText(/No tracks|can’t be played/)).toBeVisible();
    late.resolve(full);
    await still(held);
    await probe.expectNoShift();
    await expect(result).toHaveCount(0);
    expect(events.filter(e => e.componentId === route[0]).map(e => e.outcome).slice(-3)).toEqual(['loaded', 'cancelled', 'empty']);
  });

  test('KaraokePlayerRoute resolves the latest song in a held collection ' + width, async ({ page }) => {
    const gate = Promise.withResolvers();
    const { region, events, probe, still } = await open(page, width, routes[3], { read: () => gate.promise });
    await navigate(page, 'playalong/plex:43');
    await probe.settle();
    gate.resolve({ items: [item, { ...item, id: 'plex:43', title: 'New selection' }] });
    await expect(region.getByText('Player ready')).toBeVisible();
    await expect(page.locator('.piano-chrome__crumb--current')).toHaveText('New selection');
    await expect(page.getByText('Sample item')).toHaveCount(0);
    await still();
    await probe.expectNoShift();
    expect(events.map(e => e.outcome)).toEqual(['loaded', 'loaded']);
  });

  test('LecturePlayerRoute learner changes during a held answer ' + width, async ({ page }) => {
    const late = Promise.withResolvers();
    const current = Promise.withResolvers();
    const replies = { read: (_, params) => params.get('userId') === 'other' ? current.promise : late.promise };
    const { region, result, events, probe, snapshot, still } = await open(page, width, routes[4], replies);
    const previous = await snapshot();
    await page.locator('.piano-chrome__user').click();
    await page.getByText('Other', { exact: true }).first().click();
    await expect(page.locator('.piano-chrome__username')).toHaveText('Other');
    late.resolve(full);
    const held = await still(previous);
    await expect(result).toHaveCount(0);
    await expect(region.locator('.ds-skeleton').first()).toBeVisible();
    current.resolve({ items: [] });
    await expect(region.getByText(/can’t be played/)).toBeVisible();
    await still(held);
    await probe.expectNoShift();
    expect(events.map(e => e.outcome).slice(-2)).toEqual(['cancelled', 'empty']);
  });

  test('MusicPlayerRoute retains stale queue through failed refresh ' + width, async ({ page }) => {
    const gate = Promise.withResolvers();
    const replies = { read: () => full };
    const { region, result, events, probe, still } = await open(page, width, routes[1], replies);
    await expect(result).toHaveText('Sample item');
    // Age only the persisted queue. Changing the kiosk clock also triggers idle sign-out.
    await page.evaluate(() => new Promise((resolve, reject) => {
      const db = indexedDB.open('dayside-piano');
      db.onsuccess = () => {
        const tx = db.result.transaction('lists', 'readwrite');
        const store = tx.objectStore('lists');
        const key = 'api/v1/queue/plex:88';
        const entry = store.get(key);
        entry.onsuccess = () => store.put({ ...entry.result, at: 0 }, key);
        tx.oncomplete = () => { db.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    }));
    replies.read = () => gate.promise;
    await page.reload();
    await expect(result).toHaveText('Sample item');
    await probe.settle();
    await page.addStyleTag({ content: '.piano-keepalive-crawl { animation-play-state: paused !important }' });
    const controls = await page.evaluate(() => window.positions());
    gate.resolve({ status: 503 });
    await expect(region.getByRole('status')).toBeVisible();
    await still(controls);
    await expect(result).toHaveText('Sample item');
    await expect(region.locator('.ds-skeleton')).toHaveCount(0);
    replies.read = () => full;
    await region.getByText('Retry').click();
    await expect(region.getByRole('status')).toHaveCount(0);
    await probe.settle();
    await expect(result).toHaveText('Sample item');
    await still(controls);
    await probe.expectNoShift();
    expect(events.filter(e => e.waitType === 'refresh').map(e => e.outcome)).toEqual(['failed', 'loaded']);
  });

  for (const scenario of ['excluded', 'absent', 'overlapping']) test('Unrelated policy failure with ' + scenario + ' speed course ' + width, async ({ page }) => {
    const excluded = scenario === 'excluded';
    const gate = Promise.withResolvers();
    const engagement = Promise.withResolvers();
    const replies = { read: () => full, videos: { user_policies: { sample: { allow_speed: true } },
      collections: scenario === 'overlapping'
        ? [{ plex: '92', engagement_gate: false }, { plex: ['92', '91'], allow_speed: true }]
        : [{ plex: '91', allow_speed: true, exclude_shows: excluded ? ['88'] : [] },
        { plex: '92', engagement_gate: false }] }, policy: gate.promise, engagement: engagement.promise };
    const { result, events, probe, still } = await open(page, width, routes[4], replies);
    const controls = await still();
    const outcomes = () => events.filter(e => e.componentId === 'PianoVideoChrome').map(e => e.outcome);
    if (!excluded) await expect(result.locator('.ds-skeleton')).toBeVisible();
    gate.resolve({ items: [] });
    await expect(result.locator('.ds-slot--loading')).toHaveCount(0);
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/list/plex/92'));
    engagement.resolve({ status: 503 });
    await response;
    await still(controls);
    await expect(result.getByRole('alert')).toHaveCount(0);
    await expect(result.getByLabel('Playback speed')).toHaveCount(0);
    expect(outcomes()).toEqual(excluded ? [] : ['empty']);
    await probe.expectNoShift();
  });

  test('Lecture speed policy settles after playback controls ' + width, async ({ page }) => {
    const gate = Promise.withResolvers();
    const replies = { read: () => full, videos: { user_policies: { sample: { allow_speed: true } },
      collections: [{ label: 'Sample', plex: '91', allow_speed: true }] }, policy: gate.promise };
    const { result, events, probe, still } = await open(page, width, routes[4], replies);
    await expect(result.locator('.ds-skeleton')).toBeVisible();
    const controls = await still();
    gate.resolve({ status: 503 });
    await expect(result.getByRole('alert')).toBeVisible();
    await still(controls);
    replies.policy = { items: [{ id: 'plex:88' }] };
    await result.getByRole('button', { name: 'Retry' }).click();
    await expect(result.getByLabel('Playback speed')).toBeVisible();
    await still(controls);
    await probe.expectNoShift();
    expect(events.filter(e => e.componentId === 'PianoVideoChrome').map(e => e.outcome)).toEqual(['failed', 'loaded']);
  });
}

for (const width of [360, 1440]) for (const route of routes.slice(3)) {
  test(route[0] + ' recovers a rejected player module ' + width, async ({ page }) => {
    const gate = Promise.withResolvers();
    const replies = { read: () => full, code: gate.promise };
    const { region, events, still, probe } = await open(page, width, route, replies);
    await expect(region.locator('.ds-slot--loading .ds-skeleton')).toBeVisible();
    const controls = await still();
    gate.resolve('fail');
    await expect(region.getByRole('alert')).toBeVisible();
    await still(controls);
    await probe.expectNoShift();
    replies.code = null;
    await region.getByRole('button', { name: 'Retry' }).click();
    await expect(region.getByText('Player ready')).toBeVisible();
    expect(events.filter(e => e.waitType === 'code').map(e => e.outcome)).toEqual(['failed', 'loaded']);
  });
}
