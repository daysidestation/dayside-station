import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const report = (items, source = 'personal') => Response.json({ items }, { headers: { 'X-Entropy-Source': source } });
const samples = Array.from({ length: 9 }, (_, id) => ({ id: String(id), icon: '•', status: 'green', value: id + 1 }));

for (const width of [360, 1440]) {
  test(`Entropy keeps the clock still through retry, refresh and session change at ${width}px`, async ({ page }) => {
    // Trigger the real poll without advancing the clock widget by five minutes.
    await page.addInitScript(() => {
      const interval = window.setInterval;
      window.setInterval = (fn, ms, ...args) => {
        if (ms === 300000) window.refreshReminders = fn;
        return interval(fn, ms, ...args);
      };
    });
    const replies = Array.from({ length: 6 }, () => Promise.withResolvers());
    let reads = 0;
    const probe = await openHeld(page, {
      name: 'entropy', width, url: '/screen/office-monitor',
      answer: ({ pathname }) => {
        if (pathname === '/api/v1/screens/office-monitor') return {
          screen: 'office-monitor', input: { type: 'keyboard' },
          layout: { children: [{ widget: 'entropy', grow: 1 }, { widget: 'clock', grow: 1 }] },
        };
        if (pathname.endsWith('/home/entropy')) return replies[reads++].promise;
      },
    });
    const region = page.locator('.screen-widget').first();
    const loading = region.locator('.ds-slot--loading .entropy-panel');
    await expect(loading).toBeVisible();
    await expect(loading.locator('.entropy-item--pending')).toHaveCount(9);
    await expect(region.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
    await expect(page.locator('.screen-widget .flipUnitContainer').first()).toBeVisible();
    const anchors = ['.screen-widget:first-child', '.screen-widget:nth-child(2)', '.screen-widget .flipUnitContainer'];
    await probe.settle();
    const before = await probe.places(anchors);
    const cells = ['.entropy-item:first-child', '.entropy-item:last-child'];
    const heldCells = await probe.places(cells);
    let maximum = 0;
    const check = async (selectors, initial) => {
      const after = await probe.places(selectors);
      probe.expectStill(initial, after);
      maximum = Math.max(maximum, ...selectors.flatMap(key =>
        ['top', 'left'].map(side => Math.abs(after[key][side] - initial[key][side]))));
    };
    const stable = async () => {
      await probe.settle();
      await check(anchors, before);
    };
    const retry = region.getByRole('button', { name: 'Retry' });
    replies[0].resolve({ status: 503 });
    await expect(region.getByRole('alert')).toBeVisible();
    await stable();
    await retry.click();
    await expect(loading).toBeVisible();
    replies[1].resolve(report([]));
    await expect(region.getByText('No reminders are set up')).toBeVisible();
    await stable();
    const refresh = () => page.evaluate(() => { window.refreshReminders(); });
    await refresh();
    replies[2].resolve(report(samples));
    const grid = region.locator('.entropy-item.status-green');
    await expect(grid).toHaveCount(9);
    await stable();
    await check(cells, heldCells);
    await refresh();
    await expect.poll(() => reads).toBe(4);
    await expect(grid).toHaveCount(9);
    replies[3].resolve({ status: 503 });
    await expect(retry).toBeVisible();
    await expect(grid).toHaveCount(9);
    await expect(loading).toHaveCount(0);
    await stable();
    await check(cells, heldCells);
    await retry.click();
    await expect.poll(() => reads).toBe(5);
    await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'ds_token', storageArea: localStorage })));
    await expect(loading).toBeVisible();
    await expect(grid).toHaveCount(0);
    replies[5].resolve(report([], 'unavailable'));
    replies[4].resolve(report(samples));
    await expect(region.getByText(/sign in with a personal account/i)).toBeVisible();
    await stable();
    await expect(grid).toHaveCount(0);
    await expect(region.getByText('No reminders are set up')).toHaveCount(0);
    console.log(`Entropy ${width}: maximum movement ${maximum}px`);
    await probe.expectNoShift();
  });
}
