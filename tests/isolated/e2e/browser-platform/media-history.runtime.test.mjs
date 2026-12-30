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
