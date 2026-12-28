import { expect, test } from '@playwright/test';
import { feedStorageKeys, signIn } from './feed-session.fixture.mjs';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith('/reader/feeds') ? []
      : path.endsWith('/supervision/bootstrap') ? { enabled: false } : {};
    return route.fulfill({ json });
  });
});

function article(id, title) {
  return { id, stateKey: id, title, published: '2026-07-01T12:00:00Z', state: { isSaved: true } };
}

test('Reader keeps the entire article readable when a landscape viewport narrows to portrait', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const body = 'The detailed report follows with context and findings. '.repeat(19);
  await page.route('**/api/v1/feed/reader/stream?**', route => route.fulfill({ json: {
    items: [{ ...article('rotating', 'Rotating article'), content: `<p>${body}</p>` }],
    continuation: null,
  } }));

  await page.goto('/feed/reader?view=all');
  const disclosure = page.getByRole('button', { name: /Rotating article/ });
  await disclosure.click();
  const content = page.locator('.article-content');
  await expect(content).toBeVisible();
  await expect.poll(() => content.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
  await expect(page.getByRole('button', { name: 'Read more' })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => content.evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
  await expect(content).toHaveText(body.trim());
  await expect(page.getByRole('button', { name: 'Read more' })).toHaveCount(0);
});

test('Reader aborts a previous filter page and paginates the current stream', async ({ page }) => {
  let oldPage;
  const streamReads = [];
  await page.route('**/api/v1/feed/search?**', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('cursor') === 'saved-next') {
      oldPage = route;
      return;
    }
    return route.fulfill({ json: { items: [article('saved', 'Saved filter article')], nextCursor: 'saved-next' } });
  });
  await page.route('**/api/v1/feed/reader/stream?**', route => {
    const cursor = new URL(route.request().url()).searchParams.get('continuation');
    streamReads.push(cursor);
    return route.fulfill({ json: cursor === 'recent-next'
      ? { items: [article('more', 'More recent articles')], exhausted: true }
      : { items: [article('recent', 'Recent filter article')], continuation: 'recent-next' } });
  });

  await page.goto('/feed/reader?view=saved');
  await expect(page.getByText('Saved filter article', { exact: true })).toBeVisible();
  await expect.poll(() => Boolean(oldPage)).toBe(true);
  const canceled = page.waitForEvent('requestfailed', request => request === oldPage.request());
  await page.getByRole('group', { name: 'Article state' }).getByRole('button', { name: 'all', exact: true }).click();
  await canceled;
  await expect(page.getByText('Recent filter article', { exact: true })).toBeVisible();
  await expect(page.getByText('More recent articles', { exact: true })).toBeVisible();
  await expect(page.getByText('Saved filter article', { exact: true })).toHaveCount(0);
  expect(streamReads).toEqual([null, 'recent-next']);
});

test('Reader retains the first page and retries a failed cursor only when asked', async ({ page }) => {
  const reads = [];
  const release = Promise.withResolvers();
  await page.route('**/api/v1/feed/reader/stream?**', async route => {
    const cursor = new URL(route.request().url()).searchParams.get('continuation');
    reads.push(cursor);
    if (reads.length === 1) return route.fulfill({
      json: { items: [article('first', 'First page article')], continuation: 'next' },
    });
    if (reads.length === 2) return route.fulfill({ status: 500, json: { error: 'Unavailable' } });
    await release.promise;
    return route.fulfill({ json: { items: [article('second', 'Second page article')], exhausted: true } });
  });

  await page.goto('/feed/reader?view=all');
  const existing = page.getByText('First page article', { exact: true });
  await expect(existing).toBeVisible();
  const failure = page.getByRole('alert').filter({ hasText: 'More articles could not be loaded.' });
  await expect(failure).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(reads).toEqual([null, 'next']);
  const inbox = page.getByRole('region', { name: 'Reader articles' });
  const saved = page.getByRole('button', { name: 'saved', exact: true });
  try {
    await failure.getByRole('button', { name: 'Retry' }).press('Enter');
    await expect.poll(() => reads).toEqual([null, 'next', 'next']);
    await expect(inbox).toBeFocused();
    await expect(inbox).toHaveAttribute('aria-busy', 'true');
    await expect(existing).toBeVisible();
    await saved.focus();
  } finally {
    release.resolve();
  }
  await expect(page.getByText('Second page article', { exact: true })).toBeVisible();
  await expect(saved).toBeFocused();
  expect(reads).toEqual([null, 'next', 'next']);
});

test('Reader cancels a stalled continuation and retries only that page', async ({ page }) => {
  await page.clock.install();
  const reads = [];
  let stalled;
  let canceled = false;
  page.on('requestfailed', request => { if (request === stalled) canceled = true; });
  await page.route('**/api/v1/feed/reader/stream?**', route => {
    const cursor = new URL(route.request().url()).searchParams.get('continuation');
    reads.push(cursor);
    if (!cursor) return route.fulfill({ json: {
      items: [article('first', 'Retained article')], continuation: 'stalled-next',
    } });
    if (reads.length === 2) {
      stalled = route.request();
      return;
    }
    return route.fulfill({ json: { items: [article('second', 'Recovered article')], exhausted: true } });
  });

  await page.goto('/feed/reader?view=all');
  await expect.poll(() => Boolean(stalled)).toBe(true);
  await page.clock.fastForward(10_000);
  const error = page.getByRole('alert').filter({ hasText: 'More articles could not be loaded.' });
  await expect(error).toBeVisible();
  await expect.poll(() => canceled).toBe(true);
  await expect(page.getByText('Retained article', { exact: true })).toBeVisible();
  expect(reads).toEqual([null, 'stalled-next']);
  await error.getByRole('button', { name: 'Retry' }).press('Enter');
  await expect(page.getByText('Recovered article', { exact: true })).toBeVisible();
  expect(reads).toEqual([null, 'stalled-next', 'stalled-next']);
});

test('Reader restores a saved position after its first page supplies the scrollable rows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const offset = 2200;
  await page.route('**/api/v1/feed/workspace', route => route.fulfill({ json: {
    preferencesStored: true, checkpoints: { reader: { scrollOffset: offset, itemId: 'retired-story' } },
  } }));
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const items = Array.from({ length: 98 }, (_, i) => article(String(i), 'Reader article ' + i));
  await page.route('**/api/v1/feed/reader/stream?**', async route => {
    entered.resolve();
    await release.promise;
    return route.fulfill({ json: { items, exhausted: true } });
  });
  await page.goto('/feed/reader?view=all');
  await entered.promise;
  const inbox = page.locator('.reader-inbox');
  await expect(inbox.getByLabel('Loading articles', { exact: true })).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  release.resolve();
  await expect.poll(() => inbox.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(offset);
  await expect.poll(() => inbox.evaluate(el => el.scrollTop)).toBe(offset);
  expect(await page.getByRole('main', { name: 'Feed' }).evaluate(el => el.scrollTop)).toBe(0);
});

for (const query of ['view=saved', 'feeds=news']) {
  test('Reader keeps the default checkpoint independent of ' + query, async ({ page }) => {
    const checkpoint = { itemId: 'retired', scrollOffset: 2200 };
    const writes = [];
    await page.route('**/api/v1/feed/workspace', route => route.fulfill({ json: {
      preferencesStored: true, checkpoints: { reader: checkpoint },
    } }));
    await page.route('**/api/v1/feed/workspace/checkpoints/reader', route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: {} });
    });
    const items = Array.from({ length: 98 }, (_, i) => article(String(i), 'Story ' + i));
    await page.route(/\/api\/v1\/feed\/(reader\/stream|search)\?/, route => route.fulfill({ json: { items, exhausted: true } }));
    await page.goto('/feed/reader?' + query);
    const inbox = page.locator('.reader-inbox');
    await expect.poll(() => inbox.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(2200);
    expect(await inbox.evaluate(el => el.scrollTop)).toBe(0);
    await inbox.evaluate(el => { el.scrollTop = 1100; });
    await page.getByRole('link', { name: 'Headlines', exact: true }).click();
    await expect.poll(() => writes.length).toBeGreaterThanOrEqual(2);
    for (const write of writes) expect(write).toMatchObject(checkpoint);
    await page.getByRole('link', { name: 'Reader', exact: true }).click();
    await expect(page).toHaveURL(/\/feed\/reader$/);
    await page.getByRole('button', { name: 'all', exact: true }).click();
    await expect.poll(() => inbox.evaluate(el => el.scrollTop)).toBe(2200);
  });
}

test('Reader retains an unread checkpoint on early departure and warm rows during revalidation', async ({ page }) => {
  const checkpoint = { itemId: 'retired', scrollOffset: 2200 };
  const writes = [];
  await page.route('**/api/v1/feed/workspace', route => route.fulfill({ json: {
    preferencesStored: true, checkpoints: { reader: checkpoint },
  } }));
  await page.route('**/api/v1/feed/workspace/checkpoints/reader', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  const items = Array.from({ length: 98 }, (_, i) => article(String(i), 'Story ' + i));
  let reads = 0;
  let revalidate;
  const payload = { json: { items, exhausted: true } };
  await page.route('**/api/v1/feed/reader/stream?**', route => {
    reads++;
    if (reads === 1) return;
    if (reads === 2) return route.fulfill(payload);
    revalidate = route;
  });
  await page.goto('/feed/reader?view=all');
  await expect.poll(() => reads).toBe(1);
  const headlines = page.getByRole('link', { name: 'Headlines', exact: true });
  const reader = page.getByRole('link', { name: 'Reader', exact: true });
  await headlines.click();
  await expect.poll(() => writes.length).toBeGreaterThanOrEqual(2);
  for (const write of writes) expect(write).toMatchObject(checkpoint);
  await reader.click();
  await page.getByRole('button', { name: 'all', exact: true }).click();
  const inbox = page.locator('.reader-inbox');
  await expect.poll(() => inbox.evaluate(el => el.scrollTop)).toBe(2200);
  await inbox.evaluate(el => { el.scrollTop = 1500; });
  await headlines.click();
  await reader.click();
  await page.getByRole('button', { name: 'all', exact: true }).click();
  await expect.poll(() => Boolean(revalidate)).toBe(true);
  await expect.poll(() => inbox.evaluate(el => el.scrollTop)).toBe(1500);
  await revalidate.fulfill(payload);
  await expect(inbox.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  expect(await inbox.evaluate(el => el.scrollTop)).toBe(1500);
});

test('two Readers replay one queued item change and reconcile both open inboxes', async ({ page, context }) => {
  const pendingKey = feedStorageKeys().pending;
  await signIn(context);
  const sibling = await context.newPage();
  const pages = [page, sibling];
  const writes = [];
  const release = Promise.withResolvers();
  let saved = false;
  for (const reader of pages) {
    if (reader === sibling) await reader.routeWebSocket('**/*', () => {});
    await reader.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/feed/items/state')) {
        writes.push(route.request().postDataJSON());
        return release.promise.then(() => {
          // The canonical response also reflects an independent mark-unread.
          saved = true;
          return route.fulfill({ json: { items: [{ id: 'story', state: { isRead: false, isSaved: true } }] } });
        });
      }
      if (path.endsWith('/reader/stream')) {
        const second = new URL(route.request().url()).searchParams.get('continuation') === 'next';
        return route.fulfill({ json: second
          ? { items: [{ ...article('story', 'Shared item'), state: { isRead: !saved, isSaved: saved } }], exhausted: true }
          : { items: [article('intro', 'First page item')], continuation: 'next' } });
      }
      const json = path.endsWith('/supervision/bootstrap') ? { enabled: false } : path.endsWith('/reader/feeds') ? [] : path.endsWith('/state/summary') ? { pendingSync: 0, saved: Number(saved) } : {};
      return route.fulfill({ json });
    });
    await reader.goto('/feed/reader?view=all');
    await reader.getByRole('button', { name: /Shared item/ }).click();
    await expect(reader.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
    await reader.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }));
  }

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const pending = reader => reader.getByRole('button', { name: 'Retry 1 pending change' });
  await expect(pending(page)).toBeVisible();
  try {
    await page.evaluate(() => {
      delete navigator.onLine;
      window.dispatchEvent(new Event('online'));
    });
    await expect.poll(() => writes.length).toBe(1);
    // Observe the native contender settling while the first transport is held.
    // Waiting on the browser callback makes the negative send assertion deterministic.
    await sibling.evaluate(lockName => {
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, ...args) => {
        const result = request(name, ...args);
        if (name === lockName) {
          result.then(() => { window.itemReplaySettled = true; });
        }
        return result;
      };
      delete navigator.onLine;
      window.dispatchEvent(new Event('online'));
    }, pendingKey);
    await expect.poll(async () => writes.length > 1 || await sibling.evaluate(() => !!window.itemReplaySettled)).toBe(true);
    expect(writes).toEqual([{ itemIds: ['story'], action: 'save' }]);
    await expect(pending(sibling)).toBeVisible();
    await expect(sibling.getByRole('button', { name: 'Saved', pressed: true, exact: true })).toBeVisible();
  } finally {
    release.resolve();
  }

  for (const reader of pages) {
    await expect(pending(reader)).toHaveCount(0);
    await expect(reader.getByRole('button', { name: /First page item/ })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Mark read', exact: true })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Saved', pressed: true, exact: true })).toBeVisible();
  }
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), pendingKey)).toEqual([]);
  expect(writes).toHaveLength(1);
});
