import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

for (const width of [360, 1440]) {
  for (const owner of ['session-detail', 'menu', 'momentum', 'momentum-without-roster']) {
    test(`Fitness ${owner} preserves controls through failure and retry at ${width}`, async ({ page, baseURL, browserName }) => {
      const menu = owner === 'menu';
      const momentum = owner.startsWith('momentum');
      const roster = owner === 'momentum';
      const layout = { children: [
        { widget: momentum ? 'fitness:momentum' : 'fitness:session-detail', grow: 4, props: { sessionId: 'probe' } },
        { widget: 'clock', grow: 1 },
      ] };
      const fitness = {
        users: { primary: roster ? [{ id: 'fixture', name: 'Fixture' }] : [] },
        content: { nav_items: [{ type: 'collection', name: 'Workouts', target: { collection_id: '5' } }] },
        screens: { home: { layout, data: { sessions: { source: '/api/v1/probe/sessions' } } } },
      };
      const row = { sessionId: 'probe', date: '2026-05-28', startTime: Date.now() - 1800000,
        endTime: Date.now(), elapsedMs: 1800000, durationMs: 1800000, timezone: 'UTC',
        participants: { fixture: { displayName: 'Fixture', measuredDurationMs: 1800000 } } };
      const path = menu ? '/api/v1/fitness/menu/5' : momentum ? '/api/v1/probe/sessions' : '/api/v1/fitness/sessions/probe';
      const config = Promise.withResolvers();
      let menuRead = false;
      const first = Promise.withResolvers();
      const retry = Promise.withResolvers();
      let read = first;
      await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
      const probe = await openHeld(page, { width, name: owner, url: menu ? '/fitness/menu/5' : '/fitness/home',
        answer: ({ pathname }) => {
          if (pathname === '/api/v1/fitness') {
            // The mounted menu starts its read before the parent FitnessApp effect.
            if (menu && !menuRead) {
              menuRead = true;
              return config.promise;
            }
            return { fitness };
          }
          if (pathname === path) return read.promise;
          if (pathname === '/api/v1/probe/sessions') return { sessions: [] };
        } });
      const region = page.locator(menu ? '.fitness-app-viewport' : '.screen-widget').first();
      const anchors = ['.fitness-app-viewport', ...(menu ? ['.fitness-navbar', '.fitness-grid', '.show-card']
        : ['.screen-widget', '.screen-widget:nth-child(2)', ...(roster
          ? ['card', 'who', 'hero', 'weekbar', 'weekfill'].map(k => '.fitness-momentum__' + k)
          : momentum ? ['.fitness-momentum__headline'] : ['.session-detail__header', '.session-detail__chart', '.session-detail__timeline'])])];
      await expect(region.locator('.ds-slot--loading').first()).toBeVisible();
      await probe.settle();
      await expect(region.locator('[aria-hidden=true] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
      const before = await probe.places(anchors);
      if (menu) {
        const fetching = page.waitForRequest(request => new URL(request.url()).pathname === path);
        config.resolve({ fitness });
        await fetching;
        await probe.settle();
        probe.expectStill(before, await probe.places(anchors));
      }
      first.resolve({ status: 503 });
      await expect(region.getByRole('alert')).toBeVisible();
      read = retry;
      const button = region.getByRole('button', { name: 'Retry' });
      await expect(button).toBeInViewport();
      await button.click();
      await expect(region.locator('.ds-slot--loading').first()).toBeVisible();
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      retry.resolve(menu ? { items: [{ id: '1', label: 'Workout', type: 'show' }] }
        : momentum ? { sessions: [row] } : { session: row });
      await expect(region.locator(menu ? '[data-testid=show-card]' : momentum ? '.fitness-momentum__zero' : '.session-detail__delete')).toBeAttached();
      await probe.settle();
      const after = await probe.places(anchors);
      console.log(JSON.stringify({ before, after }));
      probe.expectStill(before, after);
      if (owner === 'session-detail') {
        read = Promise.withResolvers();
        const requested = page.waitForRequest(request => new URL(request.url()).pathname === path);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('fitness-session-saved', { detail: { sessionId: 'probe' } })));
        await requested;
        await probe.settle();
        await expect(region.locator('.session-detail__delete')).toBeVisible();
        await expect(region.locator('.ds-slot--loading')).toHaveCount(0);
        read.resolve({ status: 503 });
        await expect(region.getByText(/Couldn’t refresh/)).toBeVisible();
        await expect(region.locator('.session-detail__delete')).toBeVisible();
        probe.expectStill(before, await probe.places(anchors));
      }
      if (browserName === 'chromium') await probe.expectNoShift();
    });
  }
}

test('selecting a row retires the focused delete button before the next session arrives', async ({ page, baseURL }) => {
  const held = Promise.withResolvers();
  const writes = [];
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().includes('/fitness/sessions/')) writes.push(request.method());
  });
  await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
  const layout = { children: [
    { id: 'left-area', children: [{ widget: 'fitness:sessions' }] },
    { id: 'right-area', children: [{ widget: 'clock' }] },
  ] };
  const first = '20260528194117';
  const second = '20260601080000';
  await openHeld(page, { width: 1440, name: 'session-switch', url: '/fitness/home/session-' + first,
    answer: ({ pathname }) => {
      if (pathname === '/api/v1/fitness') return { fitness: { screens: { home: {
        layout, data: { sessions: { source: '/api/v1/probe/sessions' } },
      } } } };
      if (pathname === '/api/v1/probe/sessions') return { sessions: [{ sessionId: second, date: '2026-06-01', elapsedMs: 120000 }] };
      if (pathname.endsWith('/' + first)) return { session: { sessionId: first } };
      if (pathname.endsWith('/' + second)) return held.promise;
    } });
  const remove = page.locator('.session-detail__delete');
  await remove.click();
  await expect(remove).toHaveText('Delete?');
  await remove.focus();
  // Activate the row without moving focus first, like a remote selection.
  await page.locator('[data-session-id="' + second + '"]').evaluate(row => row.click());
  await expect(page.locator('.session-detail--pending')).toBeVisible();
  await expect(remove).not.toBeFocused();
  await expect(remove).toBeDisabled();
  await expect(page.locator('.session-detail__add-memo')).toBeDisabled();
  const box = await remove.boundingBox();
  await page.keyboard.press('Tab');
  await expect(remove).not.toBeFocused();
  await expect(page.locator('.session-detail__add-memo')).not.toBeFocused();
  // Enter can legitimately close the pane or reselect the row from the pad.
  // Attempt to focus the disabled delete button from a neutral position.
  await remove.evaluate(button => { document.activeElement.blur(); button.focus(); });
  await expect(remove).not.toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  expect(writes).toEqual([]);
  // If the pad toggled the row, select it again while the response is still held.
  if (!await remove.count()) await page.locator('[data-session-id="' + second + '"]').click();
  await expect(remove).toBeDisabled();
  held.resolve({ session: { sessionId: second } });
  await expect(remove).toBeEnabled();
  await expect(remove).toHaveAccessibleName('Delete session');
  expect(writes).toEqual([]);
});
