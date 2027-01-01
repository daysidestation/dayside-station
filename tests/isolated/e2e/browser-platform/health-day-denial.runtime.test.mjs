import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const date = '2026-11-22';
const row = (id, name, version = 2, calories = 100) => ({
  uuid: id, id, name, kind: 'item', mealTime: 'evening', date, version, calories, grams: 100,
});
const day = (...items) => {
  const food = items.reduce((sum, item) => sum + item.calories, 0);
  return { items, date, revision: 1, budget: { budget: 2000, food, remaining: 2000 - food } };
};
const saved = row('a', 'AckEggs', 3, 300);
const other = row('b', 'EditorBeans');
const anchors = ['[aria-label="Food log"]', '.health-day-input', '.health-weekstrip', '[aria-label="Health settings"]'];

for (const width of [360, 1440]) for (const status of [401, 403]) {
  test(`food log clears saved rows and ${status === 401 ? 'editor' : 'delete'} on ${status} at ${width}`, async ({ page }) => {
    const errors = [], writes = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (request.url().includes('/nutrilist/')) writes.push(request.method());
    });
    await page.clock.setFixedTime(new Date(date + 'T18:00:00Z'));
    let reads = 0;
    let reply = day(row('a', 'BeforeEggs'), other);
    const hold = () => {
      const gate = Promise.withResolvers();
      reply = gate.promise;
      return value => { reply = value; gate.resolve(value); };
    };
    const probe = await openHeld(page, { name: 'food log', width, url: '/health/today?date=' + date,
      answer: async url => {
        const path = url.pathname;
        if (path.endsWith('/context')) return { userId: 'fixture' };
        if (path.endsWith('/nutrilist/a')) return { committed: true, item: saved };
        if (path.endsWith('/pending')) return { pending: [] };
        if (path.endsWith('/observations')) return { observations: [] };
        if (path.endsWith('/day')) {
          if (url.searchParams.get('date') !== date) return { date: url.searchParams.get('date'), items: [] };
          reads++;
          return reply;
        }
      } });
    const button = name => page.getByRole('button', { name, exact: true }).first();
    const log = page.locator(anchors[0]);
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const clean = async () => {
      expect(await page.evaluate(() => document.body.outerHTML.match(/AckEggs|EditorBeans|BeforeEggs/g))).toBeNull();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^(Save|Delete)$/ })).toHaveCount(0);
      await expect(log).not.toContainText('300 kcal');
    };
    await button('Edit BeforeEggs').click();
    await page.getByLabel('Name', { exact: true }).fill('AckEggs');
    const confirm = hold();
    await button('Save').click();
    await expect(button('Edit AckEggs')).toBeVisible();
    await expect(log).toHaveAttribute('aria-busy', 'true');
    confirm(day(saved, other));
    await expect(log).not.toHaveAttribute('aria-busy', 'true');
    reply = { status: 503 };
    await focus();
    const retry = page.getByRole('button', { name: /Retry/ }).first();
    await expect(retry).toBeVisible({ timeout: 8000 });
    await expect(button('Edit AckEggs')).toBeVisible();
    const restore = hold();
    await retry.press('Enter');
    await expect(log).toHaveAttribute('aria-busy', 'true');
    await expect(button('Edit EditorBeans')).toBeVisible();
    await expect(log.locator('.ds-skeleton')).toHaveCount(0);
    restore(day(saved, other));
    await expect(log).not.toHaveAttribute('aria-busy', 'true');
    await button('Edit EditorBeans').click();
    if (status === 403) await button('Delete').click();
    await expect(page.getByRole('dialog')).toContainText('EditorBeans');
    await expect(button(status === 401 ? 'Save' : 'Delete')).toBeEnabled();
    const refuse = hold();
    await focus();
    await expect(log).toHaveAttribute('aria-busy', 'true');
    await probe.settle();
    await page.evaluate(() => { window.shifts = []; });
    const before = await probe.places(anchors);
    refuse({ status });
    await expect(retry).toBeVisible();
    await probe.settle();
    await clean();
    await expect(log).toBeFocused();
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();

    const fail = hold();
    await retry.press('Enter');
    await expect(log.locator('.ds-slot--loading .ds-skeleton').first()).toBeVisible();
    await expect(log.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
    await clean();
    fail({ status: 503 });
    await expect(retry).toBeVisible({ timeout: 8000 });
    await clean();
    const recover = hold();
    await button('Previous day').click();
    await expect(button('Next day')).toBeEnabled();
    const count = reads;
    await button('Next day').click();
    await expect.poll(() => reads).toBeGreaterThan(count);
    await probe.settle();
    await clean();
    const pending = await probe.places(anchors);
    await page.evaluate(() => { window.shifts = []; });
    recover(day(row('c', 'NewBread')));
    await expect(button('Edit NewBread')).toBeVisible();
    await probe.settle();
    await clean();
    probe.expectStill(pending, await probe.places(anchors));
    await probe.expectNoShift();
    expect(writes).toEqual(['PUT']);
    expect(errors).toEqual([]);
  });
}
