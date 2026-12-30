import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

// History: one device's plays at a time, and each play again from the right place.
const poster = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="100%" height="100%" fill="#365"/></svg>');
const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const film = (n, deviceId, minutes, extra = {}) => ({
  id: `s${n}`, deviceId, kind: 'media', label: `Sample film ${n}`, startedAt: at(minutes), lastStartedAt: at(minutes), count: 1,
  items: [{ contentId: `plex:${n}`, title: `Sample film ${n}`, type: 'movie', thumbnail: poster, art: { url: poster, shape: 'tall' }, startedAt: at(minutes), ...extra }],
});
const answers = { tz: 'UTC', degraded: false, sittings: [
  film(1, 'fleet:test-tv', 60, { place: { playhead: 4800, duration: 5400, finished: false } }),
  film(2, 'browser:x1', 120, { place: { playhead: 5390, duration: 5400, finished: true } }),
  film(3, 'fleet:den-tv', 60 * 30),
] };

for (const width of [360, 900, 1440]) {
  test(`at ${width}px the title, the filter and the rows stay where their shapes were`, async ({ page }) => {
    const read = Promise.withResolvers();
    const probe = await openHeld(page, { name: 'history-filter', width, url: '/library/history', answer: ({ pathname }) => (pathname.endsWith('/household/history') ? read.promise : undefined) });
    await expect(page.getByTestId('history-loading')).toBeVisible();
    await probe.settle();
    const marks = ['.history-title', '.history-filter', '.history-day-head', '.history-sitting:nth-child(1)', ...(width >= 1100 ? ['.history-pane-head'] : [])];
    // Its right edge is what stays: its words are as long as the longest name.
    const right = () => page.locator('.history-filter').evaluate((el) => el.getBoundingClientRect().right);
    const held = await probe.places(marks);
    const edge = await right();
    read.resolve(answers);
    const filter = page.getByRole('combobox', { name: 'Played on' });
    await expect(filter).toBeVisible();
    const now = await probe.places(marks);
    for (const mark of marks) expect(Math.abs(now[mark].top - held[mark].top), mark).toBeLessThanOrEqual(8);
    expect(Math.abs(await right() - edge)).toBeLessThanOrEqual(1);
    await probe.expectNoShift();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    await expect(filter.locator('option')).toHaveCount(4);
    await filter.selectOption({ label: 'A browser' });
    await expect(page.locator('.history-sitting')).toHaveCount(1);
    await expect(page.getByTestId('history-sitting-0-line')).toHaveText('A browser · Film · Finished');
    await filter.selectOption({ label: 'Every device' });
    await expect(page.locator('.history-sitting')).toHaveCount(3);
  });
}

test('what was left unfinished resumes, what was finished plays again', async ({ page }) => {
  await openHeld(page, { name: 'history-resume', width: 360, url: '/library/history', answer: ({ pathname }) => (pathname.endsWith('/household/history') ? answers : undefined) });
  await expect(page.getByTestId('history-sitting-0-line')).toContainText('Film · Stopped 10 min before the end');
  await page.getByTestId('history-sitting-0-toggle').click();
  await expect(page.getByTestId('history-sitting-0-play')).toHaveText('Resume');
  await page.getByTestId('history-sitting-1-toggle').click();
  await expect(page.getByTestId('history-sitting-1-play')).toHaveText('Play again');
});

test('two people, an item that is gone and a device that is off: each row says what is true, and a play that cannot go says so', async ({ page }) => {
  const people = [{ id: 'person-a', name: 'Person A' }, { id: 'person-b', name: 'Person B' }];
  const sittings = [
    { ...film(1, 'fleet:den', 30), kind: 'app', surface: 'fitness', label: 'Workout · Person A & Person B', audience: people },
    // The library no longer has it: its name is the one it was played under, with no picture.
    film(2, 'fleet:den', 60, { thumbnail: null, art: { url: null, shape: 'tall' } }),
  ];
  const sent = [];
  await openHeld(page, { name: 'history-edges', width: 390, url: '/library/history', answer: ({ pathname, searchParams }) => {
    if (pathname.endsWith('/household/history')) return { tz: 'UTC', degraded: false, more: false, devices: ['fleet:den'], sittings };
    if (pathname.endsWith('/device/config')) return { devices: { den: { name: 'Den TV', fleet: true, content_control: { provider: 'fixture' } } } };
    if (pathname.endsWith('/media/screens')) return { screens: [{ id: 'fleet:den', screenId: 'den', name: 'Den TV' }] };
    if (pathname.endsWith('/info/plex/2')) return { status: 404 };
    if (pathname.endsWith('/device/den/load')) { sent.push(JSON.parse(searchParams.get('itemAction') ?? 'null')); return { ok: false, error: 'Den TV did not answer', failedStep: 'power' }; }
    return undefined;
  } });
  await page.getByRole('button', { name: /Plays on/ }).click();
  await page.getByText('Den TV', { exact: true }).last().click();
  await page.keyboard.press('Escape');
  const [workout, gone] = [page.getByTestId('history-sitting-0'), page.getByTestId('history-sitting-1')];
  await expect(workout).toContainText('Workout · Person A & Person B');
  await expect(workout.getByTestId('history-faces').getByRole('img')).toHaveCount(2);
  await expect(gone).toContainText('Sample film 2');
  await expect(gone.getByTestId('history-sitting-1-line')).toHaveText('Den TV · Film');

  await page.getByTestId('history-sitting-1-toggle').click();
  await page.getByTestId('history-sitting-1-play').click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent[0].item).toMatchObject({ contentId: 'plex:2', seconds: 0, resume: false });
  await expect(page.getByText(/Den TV/).filter({ hasText: /couldn’t|couldn't|did not|didn’t|not answer|failed/i }).first()).toBeVisible();

  await page.goto('/library/history');
  await page.getByTestId('history-sitting-1-toggle').click();
  await page.getByRole('button', { name: 'Open Sample film 2' }).click();
  await expect(page).toHaveURL(/\/library\/item\/plex\/2$/);
  await expect(page.getByText('That isn’t in the Library')).toBeVisible();
});

test('an item that is gone, played here: the page says so at once', async ({ page }) => {
  await openHeld(page, { name: 'history-gone-here', width: 390, url: '/library/history', answer: ({ pathname }) => {
    if (pathname.endsWith('/household/history')) return { ...answers, sittings: [film(2, 'browser:x1', 60, { thumbnail: null })] };
    if (/\/(play|info|queue|list)\/plex(\/|:|%3A)2(\/|$)/.test(pathname)) return { status: 404 };
    return undefined;
  } });
  await page.getByTestId('history-sitting-0-toggle').click();
  await page.getByTestId('history-sitting-0-play').click();
  const notice = page.getByTestId('media-outcome-anchor');
  await expect(notice).toContainText("Sample film 2 isn't in the Library any more");
  await expect(notice).not.toContainText(/\b(404|[A-Z]+_[A-Z_]+)\b/);
});

test('a queue on repeat whose titles are all gone tries each once, stops and says so', async ({ page }) => {
  const queue = ['a', 'b', 'c'].map((id) => ({ queueItemId: `q-${id}`, contentId: `plex:${id}`, title: `Sample ${id}`, format: 'video', priority: 'queue' }));
  const now = new Date().toISOString();
  const saved = { 'media-app.session': JSON.stringify({ schemaVersion: 1, sessionId: 's1', updatedAt: now, wasPlayingOnUnload: false,
    snapshot: { sessionId: 's1', state: 'paused', currentItem: queue[0], position: 0, queue: { items: queue, currentIndex: 0, upNextCount: 0 },
      config: { shuffle: false, repeat: 'all', shader: null, volume: 50, playbackRate: 1 }, meta: { ownerId: 'x1', updatedAt: now } } }) };
  const loads = [];
  await openHeld(page, { name: 'gone-round', width: 390, url: '/library', saved, answer: ({ pathname }) => {
    const gone = /\/(play|info|queue|list)\/plex(?:\/|:|%3A)([abc])(\/|$)/.exec(pathname);
    if (gone?.[1] === 'play') loads.push(gone[2]);
    return gone ? { status: 404 } : undefined;
  } });
  await page.getByTestId('media-mini-player').getByRole('button', { name: /^(Play|Resume)/ }).first().click();
  await expect(page.getByTestId('media-outcome-anchor')).toContainText('Nothing in the queue is in the Library any more');
  const tried = loads.length;
  await page.waitForTimeout(3000);
  expect(loads.length).toBe(tried);
  expect(new Set(loads)).toEqual(new Set(['a', 'b', 'c']));
});
