import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';
import { feedStorageKeys, feedToken as token, signIn } from './feed-session.fixture.mjs';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith('/reader/feeds') ? []
      : shellAnswer(path);
    return route.fulfill({ json });
  });
});

// The annotation workflow lives in Scroll detail. Reader never mounts the editor.
function article(id, title) {
  return { id, title, source: 'reddit', tier: 'wire', contentType: 'article', meta: { sourceName: 'Fixture' }, state: { isRead: true } };
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.route('**/api/v1/feed/detail/*', route => route.fulfill({ json: {
    sections: [{ type: 'article', data: { html: '<p>Article body</p>' } }],
  } }));
});

test('Feed detail refreshes the reopened article when a pending note saves', async ({ page }) => {
  const reads = [];
  let save;
  let notes = [];
  let failNotesRead = false;
  await signIn(page);
  await page.route('**/api/v1/feed/scroll/sessions', route => route.fulfill({ json: {
    items: [article('note-story', 'Article with a pending note'), article('other-story', 'Another article')],
    sessionId: 'fixture', hasMore: false,
  } }));
  await page.route('**/api/v1/feed/annotations?**', route => {
    const itemId = new URL(route.request().url()).searchParams.get('itemId');
    reads.push(itemId);
    if (failNotesRead) return route.abort('failed');
    return route.fulfill({ json: { annotations: itemId === 'note-story' ? notes : [] } });
  });
  await page.route('**/api/v1/feed/annotations', route => { save = route; });

  await page.goto('/feed/scroll');
  const articleHeader = page.getByRole('button', { name: /Open: Article with a pending note/ });
  await articleHeader.click();
  const story = page.locator('.feed-annotations');
  const note = story.getByRole('textbox', { name: 'Add a note' });
  await note.fill('Remember this story');
  await story.getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => save?.request().method()).toBe('POST');
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await articleHeader.click();
  await expect(note).toBeVisible();
  expect(reads.filter(id => id === 'note-story')).toHaveLength(2);

  const saved = { ...save.request().postDataJSON(), createdAt: '2026-07-01T12:30:00Z' };
  expect(saved.itemId).toBe('note-story');
  notes = [saved];
  await save.fulfill({ json: { annotation: saved } });

  await expect(story.getByText('Remember this story', { exact: true })).toBeVisible();
  await expect.poll(() => reads.filter(id => id === 'note-story').length).toBe(3);
  expect(reads.filter(id => id === 'other-story')).toHaveLength(0);

  failNotesRead = true;
  await page.keyboard.press('Escape');
  await articleHeader.click();
  await expect(story.getByText('Showing notes saved on this device.')).toBeVisible();
  await expect(story.getByText('Remember this story', { exact: true })).toBeVisible();
});

test('Feed detail keeps a retired account note acknowledgement out of the replacement account', async ({ page, context }) => {
  const ownerOf = route => route.request().headers().authorization === 'Bearer ' + token('bob') ? 'bob' : 'amy';
  let save;
  let bobReads = 0;
  let bobRead;
  await signIn(page, 'amy');
  // The replacement account reopens the shared URL through its own item lookup.
  await page.route('**/api/v1/feed/items/' + Buffer.from('shared-note-story').toString('base64url'), route =>
    route.fulfill({ json: { item: article('shared-note-story', ownerOf(route) + ' shared article'),
      sections: [{ type: 'article', data: { html: '<p>Shared story</p>' } }] } }));
  await page.route('**/api/v1/feed/workspace', route => route.fulfill({ json: { preferencesStored: true } }));
  await page.route('**/api/v1/feed/scroll/sessions', route => route.fulfill({ json: {
    items: [article('shared-note-story', ownerOf(route) + ' shared article')], sessionId: 'fixture', hasMore: false,
  } }));
  await page.route('**/api/v1/feed/annotations?**', route => {
    if (ownerOf(route) === 'amy') return route.fulfill({ json: { annotations: [] } });
    bobReads++;
    bobRead = route;
  });
  await page.route('**/api/v1/feed/annotations', route => { save = route; });

  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: /Open: amy shared article/ }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('Amy private note');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => save && ownerOf(save)).toBe('amy');

  await context.route('**/note-test-tab', route => route.fulfill({ contentType: 'text/html', body: '<title>Account switch</title>' }));
  const switcher = await context.newPage();
  await switcher.goto('/note-test-tab');
  const bobCache = feedStorageKeys('bob').annotationCache;
  await switcher.evaluate(([bob, cache]) => {
    localStorage.setItem(cache, JSON.stringify([
      { id: 'bob-cached', itemId: 'shared-note-story', note: 'Bob cached note' },
    ]));
    localStorage.setItem('ds_token', bob);
  }, [token('bob'), bobCache]);
  await expect(page.getByText('bob shared article', { exact: true }).first()).toBeVisible();
  await expect.poll(() => bobReads).toBe(1);

  const acknowledgement = page.waitForEvent('requestfinished', request => request === save.request());
  await save.fulfill({ json: { annotation: save.request().postDataJSON() } });
  await acknowledgement;
  await bobRead.abort('failed');
  await expect(page.getByText('Bob cached note', { exact: true })).toBeVisible();
  await expect(page.getByText('Amy private note', { exact: true })).toHaveCount(0);
  expect(bobReads).toBe(1);
  expect(await switcher.evaluate(cache => JSON.parse(localStorage.getItem(cache)), bobCache)).toEqual([
    { id: 'bob-cached', itemId: 'shared-note-story', note: 'Bob cached note' },
  ]);
  await switcher.close();
});

test('Feed detail shows a late offline save in the reopened article and replays it once', async ({ page }) => {
  let write;
  let sent = 0;
  let saved;
  await signIn(page);
  await page.route('**/api/v1/feed/scroll/sessions', route => route.fulfill({ json: {
    items: [article('notes', 'First story'), article('other', 'Other story')], sessionId: 'fixture', hasMore: false,
  } }));
  await page.route('**/api/v1/feed/annotations?**', route => {
    const itemId = new URL(route.request().url()).searchParams.get('itemId');
    return route.fulfill({ json: { annotations: saved && itemId === 'notes' ? [saved] : [] } });
  });
  await page.route('**/api/v1/feed/annotations', route => {
    if (++sent === 1) { write = route; return; }
    saved = { ...route.request().postDataJSON(), note: 'Reconciled note' };
    return route.fulfill({ json: { annotation: saved } });
  });
  await page.goto('/feed/scroll');
  const first = page.getByRole('button', { name: /Open: First story/ });
  await first.click();
  const story = page.locator('.feed-annotations');
  const draft = story.getByRole('textbox', { name: 'Add a note' });
  await draft.fill('Pending note');
  await story.getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => Boolean(write)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(draft).toHaveCount(0);
  await first.click();
  await expect(draft).toBeVisible();
  await write.abort('failed');
  await expect(story.getByText('Pending note', { exact: true })).toBeVisible();
  await expect(story.getByText('1 note change waiting to sync.')).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(story.getByText('Reconciled note', { exact: true })).toBeVisible();
  await expect(story.getByText('1 note change waiting to sync.')).toHaveCount(0);
  expect(sent).toBe(2);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Open: Other story/ }).click();
  await expect(draft).toBeVisible();
  await expect(story.getByText('Reconciled note', { exact: true })).toHaveCount(0);
});

test('Feed detail observes a note queued and acknowledged in another tab', async ({ page, context }) => {
  const original = { id: 'note', itemId: 'story', note: 'Original note' };
  const updated = { ...original, note: 'Server revision' };
  let reads = 0;
  const writes = [];
  const keys = feedStorageKeys();
  await signIn(context);
  await page.route('**/api/v1/feed/scroll/sessions', route => route.fulfill({ json: {
    items: [article('story', 'Shared story')], sessionId: 'fixture', hasMore: false,
  } }));
  await page.route('**/api/v1/feed/annotations?**', route => {
    reads++;
    return reads === 1 ? route.fulfill({ json: { annotations: [original] } }) : route.abort('failed');
  });
  await page.route('**/api/v1/feed/annotations/note', route => {
    writes.push(route.request().method());
    return route.fulfill({ json: { annotation: updated } });
  });
  await page.goto('/feed/scroll');
  await page.getByRole('button', { name: /Open: Shared story/ }).click();
  await expect(page.getByText(original.note, { exact: true })).toBeVisible();
  const writer = await context.newPage();
  await writer.route('**/notes-writer', route => route.fulfill({ contentType: 'text/html', body: '<title>Notes writer</title>' }));
  await writer.goto('/notes-writer');
  const operation = {
    queueId: 'pending-edit', method: 'PATCH', path: '/api/v1/feed/annotations/note',
    data: { note: 'Pending revision' }, createdAt: '2026-07-01T12:00:00Z',
  };
  await writer.evaluate(([key, row]) => localStorage.setItem(key, JSON.stringify([row])), [keys.annotationQueue, operation]);
  await expect(page.getByText('Pending revision', { exact: true })).toBeVisible();
  await expect(page.getByText('1 note change waiting to sync.')).toBeVisible();
  await writer.evaluate(([stored, note]) => {
    localStorage.setItem(stored.annotationCache, JSON.stringify([note]));
    localStorage.setItem(stored.annotationQueue, '[]');
  }, [keys, updated]);
  await expect(page.getByText(updated.note, { exact: true })).toBeVisible();
  await expect(page.getByText('1 note change waiting to sync.')).toHaveCount(0);
  expect(writes).toEqual([]);
  await writer.close();
});
