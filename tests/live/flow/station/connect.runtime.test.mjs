import { test, expect } from '@playwright/test';
import { installStationFixtures } from './fixtures.mjs';

async function setup(context) {
  await installStationFixtures(context, { user: null, browserAccess: { signedIn: false, apps: [] } });
  await context.addInitScript(() => {
    window.previewTracks = [];
    navigator.mediaDevices.getUserMedia = async ({ video }) => {
      if (!video) throw new DOMException('No microphone', 'NotFoundError');
      const stream = document.createElement('canvas').captureStream();
      window.previewTracks.push(...stream.getTracks());
      return stream;
    };
  });
  await context.route('**/api/v1/device', route => route.fulfill({ json: { devices: [
    { id: 'living-room', name: 'Living Room', capabilities: { videoCall: true } },
    { id: 'tv 2', name: 'Den', capabilities: { videoCall: true } },
    { id: 'desk', capabilities: { contentControl: true } },
  ] } }));
  const calls = [];
  await context.route('**/api/v1/homeline/calls', route => {
    calls.push(route.request().postDataJSON().deviceId);
    return route.fulfill({ status: 409, json: { code: 'occupied' } });
  });
  return calls;
}

for (const width of [390, 1440]) {
  test('Connect routes from Station to a selected screen at ' + width, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 844 });
    const calls = await setup(context);
    await page.goto('/');
    await page.getByRole('link', { name: 'Connect', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Dayside Connect' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Living Room' })).toHaveAttribute('href', '/connect/call/living-room');
    await expect(page.getByText('Desk')).toHaveCount(0);
    expect(await page.evaluate(() => window.previewTracks.length)).toBe(0);
    await page.getByRole('link', { name: 'Den', exact: true }).click();
    await expect(page).toHaveURL(/\/connect\/call\/tv%202$/);
    const dial = page.getByRole('button', { name: 'Call Den' });
    await expect(dial).toBeEnabled();
    await expect(dial).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: /Living Room/ })).toHaveCount(0);
    expect(calls).toEqual([]);
    await dial.click();
    await expect.poll(() => calls).toEqual(['tv 2']);
    await page.getByRole('link', { name: 'Calls', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Calls' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.previewTracks.map(track => track.readyState))).toEqual(['ended']);
  });
}

test('invalid or non-callable destinations never start media or dial', async ({ page, context }) => {
  const calls = await setup(context);
  await page.goto('/connect/call/desk');
  await expect(page.getByRole('alert')).toContainText('isn’t available');
  expect(await page.evaluate(() => window.previewTracks.length)).toBe(0);
  expect(calls).toEqual([]);
});

for (const path of ['/call', '/connect/call']) {
  test(path + ' offers the call picker and uses canonical destinations', async ({ page, context }) => {
    const calls = await setup(context);
    await page.goto(path);
    const dial = page.getByRole('button', { name: 'Call Living Room' });
    await expect(dial).toBeEnabled();
    expect(calls).toEqual([]);
    await dial.click();
    await expect(page).toHaveURL(/\/connect\/call\/living-room$/);
    await expect.poll(() => calls).toEqual(['living-room']);
    expect(await page.evaluate(() => window.previewTracks.length)).toBe(1);
  });
}

test('a screen link never resumes or calls a different room', async ({ page, context }) => {
  const calls = await setup(context);
  await context.addInitScript(() => {
    sessionStorage.setItem('homeline.activeCall', JSON.stringify({ deviceId: 'living-room', callId: 'old' }));
    window.daysideCallTarget = 'living-room';
  });
  await context.route('**/api/v1/homeline/calls/old/resume', route => {
    calls.push('resume');
    return route.fulfill({ status: 404 });
  });
  await page.goto('/connect/call/tv%202');
  await expect(page.getByRole('button', { name: 'Call Den' })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.daysideCallTarget)).toBeUndefined();
  expect(calls).toEqual([]);
});

test('the native shortcut can still call its selected screen', async ({ page, context }) => {
  const calls = await setup(context);
  await context.addInitScript(() => { window.daysideCallTarget = 'living-room'; });
  await page.goto('/call');
  await expect.poll(() => calls).toEqual(['living-room']);
});

test('an empty directory leaves media off', async ({ page, context }) => {
  await setup(context);
  await context.route('**/api/v1/device', route => route.fulfill({ json: { devices: [] } }));
  await page.goto('/connect');
  await expect(page.getByText(/No screen in the house/)).toBeVisible();
  expect(await page.evaluate(() => window.previewTracks.length)).toBe(0);
});

test('disabled Home Line hides both launch links and blocks direct entry', async ({ page, context }) => {
  await installStationFixtures(context, {
    featuresOff: [{ id: 'homeline', title: 'Home line', pages: ['/connect', '/call', '/share/screen'], screenApps: ['videocall', 'screen-view'] }],
  });
  await page.goto('/');
  const connect = { name: 'Connect', exact: true };
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Study' })).toBeVisible();
  await expect(main.getByRole('link', connect)).toHaveCount(0);
  await page.getByRole('button', { name: 'Dayside Station' }).press('Enter');
  const menu = page.getByRole('dialog', { name: 'Dayside Station' });
  await expect(menu.getByRole('link', { name: 'Study' })).toBeVisible();
  await expect(menu.getByRole('link', connect)).toHaveCount(0);
  for (const path of ['/connect', '/connect/call', '/connect/call/tv%202', '/call', '/share/screen', '/app/videocall', '/app/screen-view']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Home line is turned off' })).toBeVisible();
  }
});
