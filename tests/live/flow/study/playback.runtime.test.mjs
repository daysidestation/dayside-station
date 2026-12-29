import { test, expect } from '@playwright/test';
import { makeTile } from '../../../../shared/contracts/studyDashboard.mjs';
import { installStudyFixtures } from './fixtures.mjs';

// Drive Chromium's real media clock with its silent sink. CI and unattended
// Macs may have no hardware audio output, which otherwise stalls decoding.
test.use({ launchOptions: { args: ['--disable-audio-output'] } });

const button = (surface, name) => surface.getByRole('button', { name, exact: true });
const family = page => page.getByRole('region', { name: 'Family', exact: true });
const playingElements = async context => {
  const counts = await Promise.all(context.pages().map(page =>
    page.locator('audio,video').evaluateAll(nodes => nodes.filter(node => !node.paused && !node.ended).length)));
  return counts.reduce((sum, value) => sum + value, 0);
};

async function advancing(page) {
  const elapsed = () => page.locator('audio,video').evaluateAll(nodes =>
    Math.max(0, ...nodes.filter(node => !node.paused).map(node => node.currentTime)));
  await expect.poll(elapsed, { timeout: 10000 }).toBeGreaterThanOrEqual(78);
  const start = await elapsed();
  await expect.poll(elapsed).toBeGreaterThan(start);
}

test('one local transport resumes a reading and survives a failed cast and retry', async ({ page, context }) => {
  await installStudyFixtures(context);
  const attempts = [];
  await context.route('**/api/v1/device/fixture/load**', route => {
    const url = new URL(route.request().url());
    attempts.push(JSON.parse(url.searchParams.get('itemAction')).item);
    return route.fulfill({ json: { ok: false, error: 'unreachable' } });
  });
  await page.goto('/study');
  await button(family(page), 'Listen').press('Enter');
  await advancing(page);
  await expect(page.getByRole('slider', { name: 'Playback position' })).toHaveCount(1);
  await button(page, 'Pause').click();
  await expect.poll(() => playingElements(context)).toBe(0);
  await button(page, 'Resume').click();
  await advancing(page);
  await button(family(page), 'Cast').click();
  const picker = page.getByRole('dialog', { name: 'Cast to a device' });
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(family(page), 'Cast')).toBeFocused();
  await button(family(page), 'Cast').click();
  await picker.getByTestId('picker-device-fixture').click();
  await expect(page.getByText('Waiting for playback')).toHaveCount(0);
  await button(page, 'Retry').click();
  await expect.poll(() => attempts.length).toBe(2);
  expect(attempts[0]).toMatchObject({ listId: 'family', resume: false });
  expect(attempts[1]).toEqual(attempts[0]);
  await expect.poll(() => playingElements(context)).toBe(1);
  await button(page.locator('.study-listening'), 'Stop').click();
  await expect.poll(() => playingElements(context)).toBe(0);
});

test('detached playback owns the only playing element', async ({ page, context }) => {
  await installStudyFixtures(context, { target: 'popup' });
  await page.goto('/study');
  const opening = page.waitForEvent('popup');
  await button(family(page), 'Listen').click();
  const popup = await opening;
  await expect(popup).toHaveURL(/\/study\?mode=player$/);
  await expect(popup.locator('.content-scroller')).toBeVisible();
  await expect(popup.locator('[data-dashboard-grid]')).toHaveCount(0);
  await expect(popup.locator('.content-scroller .textpanel')).toBeVisible();
  await advancing(popup);
  await button(popup, 'Pause').click();
  await expect.poll(() => playingElements(context)).toBe(0);
  await button(popup, 'Resume').click();
  await advancing(popup);
  await expect.poll(() => playingElements(context)).toBe(1);
  await expect(page.locator('.study-window-status')).toContainText('is open');
  const refresh = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/watchlists/family'));
  await popup.close();
  await refresh;
  await expect(page.locator('.study-window-status')).toHaveCount(0);
  await expect.poll(() => playingElements(context)).toBe(0);
});

test.describe('touch transport', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'light' });

  test('keeps the same audio element playing when switching tabs', async ({ page, context }) => {
    await installStudyFixtures(context);
    const tabs = ['audio', 'family'].map((id, i) => ({
      id, label: i ? 'Readings' : 'Lectures', tiles: { [id]: makeTile(id) },
      rows: [{ tiles: [id] }], phone: [{ tiles: [id] }],
    }));
    await context.route('**/api/v1/content/study/dashboard-layout', route => route.fulfill({
      json: { owner: 'sample', household: 'fixture', revision: 'two', status: 'custom',
        layout: { version: 1, home: 'audio', tabs } },
    }));
    await page.goto('/study');
    await button(page, 'Listen').tap();
    await advancing(page);
    const audio = await page.waitForFunction(() => [...document.querySelectorAll('audio')].find(node => !node.paused));
    await page.getByRole('link', { name: 'Readings' }).tap();
    await expect(family(page)).toBeVisible();
    expect(await audio.evaluate(node => node.isConnected && !node.paused)).toBe(true);
    await expect.poll(() => playingElements(context)).toBe(1);
    await button(page, 'Stop').tap();
    await expect.poll(() => playingElements(context)).toBe(0);
  });
});
