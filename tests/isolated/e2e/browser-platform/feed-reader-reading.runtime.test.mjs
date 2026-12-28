import { expect, test } from '@playwright/test';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';
import { signIn } from './feed-session.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const lead = {
  id: 'tag:google.com,2005:reader/item/0000000000000001', feedId: 'feed/1', feedTitle: 'Science',
  title: 'Science bulletin', preview: 'Today in the lab', published: '2026-12-22T08:00:00Z',
  stateKey: 'science', source: 'freshrss', origins: ['reader'], link: 'https://example.org/lab',
};
const later = { ...lead, id: 'news', stateKey: 'news', title: 'A newer article', published: '2026-12-23T08:00:00Z' };

for (const [width, theme] of [[390, 'dark'], [1440, 'light']]) {
  test('Reader keeps the lead first and downloads recovered prose at ' + width, async ({ page }) => {
    await signIn(page);
    await page.setViewportSize({ width, height: 850 });
    await page.routeWebSocket('**/*', () => {});
    const unexpected = [];
    const lookups = [];
    const updates = [];
    page.on('pageerror', err => unexpected.push(err.message));
    await page.route('**/api/**', route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      const send = json => route.fulfill({ json });
      if (isShellRead(pathname)) return send(shellAnswer(pathname));
      if (pathname.endsWith('/workspace')) return send({ preferencesStored: true, preferences: { theme } });
      if (pathname.endsWith('/reader/feeds')) return send([{ id: lead.feedId, title: lead.feedTitle }]);
      if (pathname.endsWith('/reader/stream')) return send({ items: [{ ...lead, content: '<p>Source copy</p>' }], exhausted: true });
      if (pathname.endsWith('/search')) {
        const state = searchParams.get('state');
        if (state === 'unread' && searchParams.get('daily') !== '1') unexpected.push('uncurated');
        return send({ items: [lead, later].map(item => ({ ...item, state: { isRead: state !== 'unread',
          isSaved: state === 'saved', isArchived: state === 'archived' } })),
          daily: state === 'unread' ? { date: '2026-12-23', leadId: lead.id, limit: 12 } : undefined, nextCursor: null });
      }
      if (pathname.endsWith('/items/state')) {
        const { itemIds, action } = request.postDataJSON();
        updates.push(...itemIds);
        return send({ items: itemIds.map(id => ({ id, state: { isRead: action === 'read' } })) });
      }
      if (pathname.endsWith('/items/' + Buffer.from(lead.id).toString('base64url'))) {
        lookups.push(pathname);
        return send({ sections: [{ type: 'article', data: { html: '<p>Recovered body</p><script>window.injected = true</script>' } }] });
      }
      if (pathname.includes('/annotations')) unexpected.push(pathname);
      return send({});
    });
    await page.goto('/feed/reader');
    const row = page.locator('.article-row-header').first();
    await expect(row).toContainText('Today’s lead');
    await expect(row.locator('.article-preview')).toHaveText(lead.preview);
    await expect(row.locator('.article-preview')).toBeVisible();
    expect(await row.evaluate(el => {
      const [title, preview, time] = ['.article-title', '.article-preview', '.article-time'].map(selector =>
        el.querySelector(selector).getBoundingClientRect());
      return preview.width > 0 && (preview.left >= title.right || preview.top >= title.bottom - 1)
        && (preview.right <= time.left || preview.bottom <= time.top + 1 || preview.top >= time.bottom - 1);
    })).toBe(true);
    expect(lookups).toHaveLength(0);
    await row.press('Enter');
    await expect(page.getByText('Recovered body')).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.locator('.article-expanded script')).toHaveCount(0);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Download for offline reading' }).click();
    await expect(page.getByText('Available offline', { exact: true })).toBeVisible();
    await row.press('Enter');
    await expect(row).toContainText(later.title);
    await expect(page.getByText('Today’s lead')).toHaveCount(0);
    expect(updates).toEqual([lead.id]);
    const tab = name => page.getByRole('group', { name: 'Article state' }).getByRole('button', { name, exact: true });
    await tab('offline').click();
    await expect(row).toContainText(lead.title);
    await row.click();
    await expect(page.getByText('Recovered body')).toBeVisible();
    expect(lookups).toHaveLength(1);
    for (const view of ['saved', 'archived']) {
      await tab(view).click();
      await expect(page.locator('.article-row-header')).toHaveCount(2);
      await page.locator('.article-row-header').filter({ hasText: lead.title }).click();
      await expect(page.getByText('Recovered body')).toBeVisible();
    }
    expect(lookups).toHaveLength(3);
    await tab('all').click();
    await expect(row).toContainText(lead.title);
    await row.click();
    await expect(page.getByText('Source copy')).toBeVisible();
    await page.goto('/feed/reader?feeds=feed%2F1');
    await expect(row).toContainText(lead.title);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(unexpected).toEqual([]);
  });
}

test('Reader menus target the selected category across pages, retain the row and create a Notes draft', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.routeWebSocket('**/*', () => {});
  const mutations = [];
  const preferences = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.open = url => { window.noteDraft = url; }; });
  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const send = json => route.fulfill({ json });
    if (isShellRead(pathname)) return send(shellAnswer(pathname));
    if (pathname.endsWith('/workspace')) return send({ preferencesStored: true, preferences: {} });
    if (pathname.endsWith('/preferences')) {
      preferences.push(request.postDataJSON());
      return send({ preferences: request.postDataJSON() });
    }
    if (pathname.endsWith('/reader/feeds')) return send([
      { id: 'feed/1', title: 'Science', categories: [{ label: 'Ideas' }] },
      { id: 'feed/2', title: 'Other', categories: [{ label: 'Places' }] },
    ]);
    if (pathname.endsWith('/reader/stream')) {
      if (!searchParams.has('excludeRead')) return send({ items: [{ ...lead, content: '<p>Full text</p>' }], exhausted: true });
      if (searchParams.get('continuation')) return send({ items: [lead, later] });
      return send({ items: [{ ...later, id: 'excluded', feedId: 'feed/2' }], continuation: 'next' });
    }
    if (pathname.endsWith('/items/state')) {
      const data = request.postDataJSON();
      mutations.push(data);
      return send({ items: data.itemIds.map(id => ({ id, state: { isRead: true } })) });
    }
    return send({});
  });
  await page.goto('/feed/reader?view=all');
  const button = name => page.getByRole('button', { name, exact: true });
  const option = name => page.getByRole('menuitem', { name, exact: true });
  await button('All feeds').click({ button: 'right' });
  await option('Expand all categories').click();
  await button('Science').press('Shift+F10');
  await expect(option('Show only this feed')).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Ideas').click({ button: 'right' });
  await option('Mark all as read…').click();
  await expect(page.getByText(/2 articles will change/)).toBeVisible();
  expect(mutations).toEqual([]);
  await button('Mark all as read').click();
  await expect.poll(() => mutations).toEqual([{ itemIds: [lead.id, later.id], action: 'read' }]);
  const row = page.locator('.article-row-header').first();
  await expect(row).toContainText(lead.title);
  await row.click({ button: 'right' });
  await option('Create note').click();
  const url = new URL(await page.evaluate(() => window.noteDraft), page.url());
  expect(url.pathname).toBe('/notes');
  expect(url.searchParams.get('new')).toBe([lead.title, lead.feedTitle, lead.link, lead.preview].join('\n'));
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await row.click();
  await page.locator('.feed-reading-settings summary').click();
  await page.getByLabel('Typeface').selectOption('serif');
  await expect(page.locator('.article-content')).toHaveCSS('font-family', /Bitter/);
  await expect.poll(() => preferences).toContainEqual({ typeface: 'serif' });
  expect(errors).toEqual([]);
});
