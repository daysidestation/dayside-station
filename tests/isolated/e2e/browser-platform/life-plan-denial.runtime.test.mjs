import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const person = { username: 'one', displayName: 'One' };
const goals = name => ({ goals: [{ name, id: 'walk', state: 'ready' }] });

for (const width of [360, 1440]) {
  test(`Life Goals hides revoked results through retry and recovery at ${width}`, async ({ page }) => {
    const events = [];
    page.on('console', message => {
      const match = message.text().match(/^\[Logger\] ui\.loading\.complete (.*)$/);
      if (!match) return;
      const event = JSON.parse(match[1]);
      if (event.componentId === 'GoalsView' && event.regionId === 'Goals') events.push(event);
    });
    const reads = Array.from({ length: 7 }, () => Promise.withResolvers());
    let count = 0;
    const probe = await openHeld(page, {
      name: 'life-goals-denied', url: '/life/plan/goals', width,
      answer({ pathname }) {
        if (pathname.endsWith('/life/users')) return { users: [person] };
        if (pathname.endsWith('/life/user')) return person;
        if (pathname.endsWith('/life/plan/goals')) return reads[count++].promise;
        if (pathname.includes('/life/log/')) return { days: {} };
      },
    });
    const region = page.locator('[aria-label="Goals results"]');
    const retry = region.getByRole('button', { name: 'Retry' });
    const prior = region.getByText('Known goal');
    const shape = region.locator('.ds-slot--loading');
    await expect(shape).toBeVisible();
    await probe.settle();
    reads[0].resolve(goals('Known goal'));
    await expect(prior).toBeVisible();

    // Search mounts a second reader of the same goals, starting a real refresh.
    await page.locator('button[aria-label="Search Life"]').click();
    await page.locator('input[aria-label="Search Life"]').fill('known');
    await expect(page.locator('.life-search').getByText('Known goal')).toBeVisible();
    await expect.poll(() => count).toBe(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('.life-search')).toHaveCount(0);
    await probe.settle();
    const anchors = ['button[aria-label="Search Life"]', '[aria-label="Goals results"]'];
    const before = await probe.places(anchors);
    await page.evaluate(() => { window.shifts = []; });
    for (const read of reads.slice(1, 4)) read.resolve({ status: 503 });
    await expect(retry).toBeVisible({ timeout: 8000 });
    await expect(prior).toBeVisible();
    await retry.press('Enter');
    await expect.poll(() => count).toBe(5);
    await expect(prior).toBeVisible();
    await expect(shape).toHaveCount(0);
    reads[4].resolve({ status: 403 });
    await expect(region.locator('.ds-slot--failed')).toBeVisible();
    await expect(prior).toHaveCount(0);
    await page.evaluate(() => {
      window.exposed = false;
      window.appearances = [];
      document.addEventListener('animationstart', event => {
        if (event.animationName === 'ds-slot-appear' && region.contains(event.target)) {
          window.appearances.push(event.target.style.animationDelay);
        }
      });
      const region = document.querySelector('[aria-label="Goals results"]');
      new MutationObserver(() => {
        if (region.textContent.includes('Known goal')) window.exposed = true;
      }).observe(region, { subtree: true, childList: true, characterData: true });
    });
    for (const index of [5, 6]) {
      await retry.press('Enter');
      await expect.poll(() => count).toBe(index + 1);
      await probe.settle();
      await expect(prior).toHaveCount(0);
      await expect(shape).toBeVisible();
      await expect(region).toBeFocused();
      await expect(shape.locator('a[href],button:enabled,input:enabled,[tabindex="0"]')).toHaveCount(0);
      probe.expectStill(before, await probe.places(anchors));
      reads[index].resolve(index === 5 ? { status: 403 } : goals('Healthy goal'));
      if (index === 5) await expect(retry).toBeVisible();
    }
    await expect(region.getByText('Healthy goal')).toBeVisible();
    expect(await page.evaluate(() => window.exposed)).toBe(false);
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();
    console.log({ width, before, events, appearances: await page.evaluate(() => window.appearances) });
    expect(events.map(e => [e.waitType, e.outcome])).toEqual([
      ['api', 'loaded'], ['refresh', 'failed'], ['refresh', 'failed'], ['api', 'failed'], ['api', 'loaded'],
    ]);
    expect(new Set(events.map(e => e.waitId)).size).toBe(events.length);
    for (const event of events) {
      expect(event.missing).toBe(false);
      expect(event.elapsedMs).toBeGreaterThanOrEqual(event.visibleMs);
      expect(event.visibleMs > 0).toBe(event.waitType === 'api');
    }
  });
}
