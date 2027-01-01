import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const context = sub => ({ needsSetup: false, householdId: 'fixture', user: { sub }, browserAccess: { signedIn: true, apps: ['notes'] } });
const notes = { notes: Array.from({ length: 6 }, (_, i) => ({ id: String(i + 1), title: 'Entry ' + i, notebookId: 'one', updatedAt: 1 })) };
const books = { notebooks: [{ id: 'one', title: 'Collection' }] };

for (const width of [360, 1440]) {
  test(`Notes holds list, reader and picture through retries at ${width}`, async ({ page }) => {
    const gates = Array.from({ length: 6 }, () => Promise.withResolvers());
    let list = 0, picture = 0, detail = 0;
    const probe = await openHeld(page, { name: 'notes', width, url: '/notes', answer: ({ pathname }) => {
      if (pathname.endsWith('/auth/context')) return context('first');
      if (pathname.endsWith('/notes/notebooks')) return books;
      if (pathname.endsWith('/notes')) return gates[list++].promise;
      if (pathname.endsWith('/notes/1')) return gates[2 + detail++].promise;
      if (pathname.includes('/notes/pictures/')) return gates[4 + picture++].promise;
    } });
    let maximum = 0;
    const stable = async selectors => {
      await probe.settle();
      const before = await probe.places(selectors);
      return async () => {
        await probe.settle();
        const after = await probe.places(selectors);
        probe.expectStill(before, after);
        maximum = Math.max(maximum, ...selectors.flatMap(key =>
          ['top', 'left'].map(side => Math.abs(before[key][side] - after[key][side]))));
      };
    };
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(page.locator('.notes-list__item')).toHaveCount(6);
    await expect(page.locator('.notes-list__picker option,.notes-rail__count').first()).not.toContainText('0');
    await expect(page.locator('.ds-slot [aria-hidden=true] :is(button:enabled,input:enabled,a[href],[tabindex="0"])')).toHaveCount(0);
    const controls = await stable(['.notes-list__search-input', '.notes-list__new', width === 360 ? '.notes-list__picker' : '.notes-rail h2']);
    const rows = await stable(['.notes-list__items li:first-child', '.notes-list__items li:last-child']);
    gates[0].resolve({ status: 500 });
    await expect(page.locator('.notes-list [role=alert]')).toBeVisible();
    await controls();
    await retry.click();
    gates[1].resolve(notes);
    await expect(page.getByText('Entry 0')).toBeVisible();
    await rows();
    await controls();
    await probe.expectNoShift();
    await page.getByText('Entry 0').click();
    await expect(page.locator('.notes-reader .ds-slot--loading')).toBeVisible();
    await page.evaluate(() => { window.shifts = []; });
    const reader = await stable(['.notes-reader__header', width === 360 ? '.notes-reader__back' : '.notes-list__search-input']);
    gates[2].resolve({ status: 500 });
    await expect(retry).toBeVisible();
    await reader();
    await retry.click();
    gates[3].resolve({ id: '1', title: 'Title', body: 'Before\n\n![Photo](:/' + 'a'.repeat(32) + ')\n\nAfter' });
    await expect(page.getByText('After')).toBeVisible();
    await reader();
    const paragraphs = await stable(['.notes-reader__markdown p:first-child', '.notes-reader__markdown p:last-child']);
    gates[4].resolve({ status: 500 });
    await expect(retry).toBeVisible();
    await paragraphs();
    await retry.click();
    gates[5].resolve(new Response('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="144"/>', { headers: { 'content-type': 'image/svg+xml' } }));
    await expect(page.getByAltText('Photo')).toBeVisible();
    await paragraphs();
    await reader();
    await probe.expectNoShift();
    console.log(`Notes ${width} maximum movement ${maximum}px`);
  });

  test(`Notes retires a pending save when the shell changes account at ${width}`, async ({ page }) => {
    let owner = 'first', reads = 0, confirmations = 0;
    const save = Promise.withResolvers();
    await openHeld(page, { name: 'notes-account', url: '/notes', width, answer: ({ pathname }) => {
      if (pathname.endsWith('/auth/context')) {
        if (owner === 'second') confirmations++;
        return context(owner);
      }
      if (pathname.endsWith('/notes/notebooks')) return books;
      if (pathname.endsWith('/notes')) {
        if (owner === 'first' && reads++) return save.promise;
        return { notes: [{ id: '1', title: owner }] };
      }
    } });
    await expect(page.getByText('first', { exact: true })).toBeVisible();
    await page.locator('.notes-list__new').click();
    await page.getByLabel('Title', { exact: true }).fill('Personal draft');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => reads).toBe(2);
    owner = 'second';
    await page.evaluate(() => {
      localStorage.setItem('ds_token', 'fixture.' + btoa(JSON.stringify({ sub: 'second' })) + '.fixture');
      window.dispatchEvent(new StorageEvent('storage', { key: 'ds_token', storageArea: localStorage }));
    });
    await expect(page.getByText('second', { exact: true })).toBeVisible();
    // A second shell context check confirms the replacement even in cookie-only mode.
    await page.evaluate(() => window.dispatchEvent(new Event('dayside:feature-off')));
    await expect.poll(() => confirmations).toBeGreaterThan(0);
    await expect(page.getByText('second', { exact: true })).toBeVisible();
    await expect(page.locator('.notes-reader__editor')).toHaveCount(0);
    save.resolve({ id: 'old', title: 'Personal draft' });
    await page.waitForTimeout(350);
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.getByText('Personal draft')).toHaveCount(0);
  });
}

for (const width of [360, 1440]) {
  test(`Production Notes retires a pending URL draft on owner replacement at ${width}`, async ({ page }) => {
    let owner = 'one';
    const first = Promise.withResolvers();
    await openHeld(page, { name: 'notes-capture', width, url: '/notes?new=Private&view=all', answer: ({ pathname }) => {
      if (pathname.endsWith('/auth/context')) return context(owner);
      if (pathname.endsWith('/notes/notebooks')) return owner === 'one' ? first.promise : books;
      if (pathname.endsWith('/notes')) return { notes: [] };
    } });
    await expect(page.locator('.notes-list__results.ds-slot--loading')).toBeVisible();
    owner = 'two';
    await page.evaluate(() => {
      localStorage.setItem('ds_token', 'fixture.' + btoa(JSON.stringify({ sub: 'two' })) + '.fixture');
      window.dispatchEvent(new StorageEvent('storage', { key: 'ds_token', storageArea: localStorage }));
    });
    await expect(page.getByText('No notes yet')).toBeVisible();
    first.resolve(books);
    await expect(page).toHaveURL(/\/notes\?view=all$/);
    await expect(page.locator('.notes-reader__editor')).toHaveCount(0);
  });
}

function completions(page, component) {
  const events = [];
  page.on('console', message => {
    const prefix = '[Logger] ui.loading.complete ';
    if (!message.text().startsWith(prefix)) return;
    const data = JSON.parse(message.text().slice(prefix.length));
    if (data.componentId === component) events.push(data);
  });
  return events;
}

test('Compact Notes pauses list visibility when New opens before settlement', async ({ page }) => {
  const events = completions(page, 'NoteList');
  const pending = Promise.withResolvers();
  const probe = await openHeld(page, { name: 'notes-writing', width: 360, url: '/notes', answer: ({ pathname }) => {
    if (pathname.endsWith('/notes/notebooks')) return books;
    if (pathname.endsWith('/notes')) return pending.promise;
  } });
  await expect(page.locator('.notes-list .ds-slot--loading')).toBeVisible();
  await probe.settle();
  await page.locator('.notes-list__new').click();
  await expect(page.locator('.notes-list')).toHaveCount(0);
  await page.waitForTimeout(600);
  pending.resolve(notes);
  await expect.poll(() => events.length).toBe(1);
  expect(events[0].outcome).toBe('loaded');
  expect(events[0].visibleMs).toBeGreaterThan(0);
  expect(events[0].elapsedMs - events[0].visibleMs).toBeGreaterThanOrEqual(600);
});

for (const width of [360, 1440]) {
  test(`Corrupt picture bytes fail before successful decode retry at ${width}`, async ({ page }) => {
    const events = completions(page, 'KeptPicture');
    let pictures = 0;
    const probe = await openHeld(page, { name: 'notes-picture', width, url: '/notes/1', answer: ({ pathname }) => {
      if (pathname.endsWith('/notes/notebooks')) return books;
      if (pathname.endsWith('/notes')) return notes;
      if (pathname.endsWith('/notes/1')) return { id: '1', title: 'Title', body: '![Photo](:/' + 'a'.repeat(32) + ')\n\nAfter' };
      if (pathname.includes('/pictures/')) return ++pictures === 1
        ? new Response('broken', { headers: { 'content-type': 'image/png' } })
        : new Response('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="144"/>', { headers: { 'content-type': 'image/svg+xml' } });
    } });
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    const anchors = ['.notes-reader__markdown p:last-child', '.notes-reader__title'];
    await probe.settle();
    const before = await probe.places(anchors);
    await retry.click();
    await expect(page.getByAltText('Photo')).toBeVisible();
    await expect.poll(() => events.map(event => event.outcome)).toEqual(['failed', 'loaded']);
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();
  });
}
