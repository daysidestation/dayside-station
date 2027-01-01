import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

for (const width of [360, 1440]) {
  test(`controllers keep the toolbar and live input fixed through retry at ${width}`, async ({ page, baseURL }) => {
    const first = Promise.withResolvers(), retry = Promise.withResolvers();
    let reads = 0;
    await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
    const probe = await openHeld(page, {
      name: 'controllers', width, url: '/screen/office-monitor?display=app:controllers',
      answer({ pathname }) {
        if (pathname === '/api/v1/screens/office-monitor') return {
          screen: 'office-monitor', layout: { children: [{ widget: 'clock', grow: 1 }] },
          input: { type: 'keyboard' }, websocket: { commands: true, guardrails: { device: 'office-monitor' } },
        };
        if (pathname === '/api/v1/arcade-bluetooth/office-monitor') return ++reads === 1 ? first.promise : retry.promise;
        if (pathname === '/api/v1/emulator/library') return { games: [] };
      },
    });
    const owner = page.locator('.ctl-manager[role="dialog"]');
    const rows = owner.locator('.ds-slot--loading .ctl-manager__row');
    const anchors = ['.ctl-manager__header h1', '.ctl-manager__header button', '.ctl-manager__live h2'];
    await expect(rows).toHaveCount(2);
    await probe.settle();
    await expect(owner.locator('[aria-hidden=true] :is(button:enabled,input:enabled,a[href],[tabindex="0"])')).toHaveCount(0);
    const before = await probe.places(anchors);
    first.resolve({ status: 503 });
    await expect(owner.getByRole('alert')).toBeVisible();
    probe.expectStill(before, await probe.places(anchors));
    await owner.getByRole('button', { name: 'Retry' }).click();
    await expect(rows).toHaveCount(2);
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    retry.resolve({ ok: true, adapter: { enabled: true }, devices: [], capabilities: { scan: true } });
    await expect(owner.getByText(/No game controllers/)).toBeVisible();
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) {
  test(`standalone hides old saves while the next viewer waits at ${width}`, async ({ page, baseURL }) => {
    const players = Promise.withResolvers(), replacement = Promise.withResolvers();
    let viewer = 'first';
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const interval = window.setInterval;
      window.setInterval = (callback, ms, ...args) => {
        if (ms === 6 * 60 * 60 * 1000) window.refreshLibrary = callback;
        return interval(callback, ms, ...args);
      };
    });
    await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
    const probe = await openHeld(page, {
      name: 'standalone', width, url: '/games/play/test/blank',
      answer({ pathname }) {
        if (pathname === '/api/v1/emulator/library') return {
          games: [{ id: 'blank', system: 'test', title: 'Blank', saveMode: 'state' }],
          viewer: { userId: viewer, admitted: true },
        };
        if (pathname.endsWith('/players')) return viewer === 'first' ? players.promise : replacement.promise;
        if (pathname.endsWith('/start')) return { allowed: false };
      },
    });
    const panel = page.locator('.emulator-start-screen');
    const shape = panel.locator('.ds-slot--loading .emulator-launch-card');
    const anchors = ['.emulator-start-screen', '.emulator-launch-card h2'];
    await expect(shape).toBeVisible();
    await probe.settle();
    const before = await probe.places(anchors);
    const saves = id => ({ players: [{ id, name: id }], mayStartNewFor: [], mayJustPlay: false });
    players.resolve(saves(viewer));
    await expect(panel.getByText('Continue as first')).toBeVisible();
    probe.expectStill(before, await probe.places(anchors));
    viewer = 'second';
    await page.evaluate(() => window.refreshLibrary());
    await expect(shape).toBeVisible();
    await probe.settle();
    await expect(panel.getByText('Continue as first')).toHaveCount(0);
    await expect(panel.locator('button:enabled')).toHaveCount(0);
    probe.expectStill(before, await probe.places(anchors));
    replacement.resolve(saves(viewer));
    await expect(panel.getByText('Continue as second')).toBeVisible();
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();
    expect(errors).toEqual([]);
  });
}
