import { expect, test } from '@playwright/test';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block' });

test('Media Browse keeps focus within the results during a first-page retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.routeWebSocket('**/*', () => {});
  const reads = [];
  const release = Promise.withResolvers();
  await page.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (isShellRead(pathname)) return route.fulfill({ json: shellAnswer(pathname) });
    if (pathname !== '/api/v1/list/plex/fixture/expand') return route.fulfill({ json: {} });
    reads.push(searchParams.get('skip'));
    if (reads.length === 1) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    await release.promise;
    return route.fulfill({ json: {
      items: [{ id: 'plex:accepted', title: 'Accepted title', itemType: 'item' }], total: 1,
    } });
  });

  await page.goto('/media?view=browse&path=plex%2Ffixture');
  const browse = page.getByTestId('browse-view');
  const crumb = browse.getByTestId('browse-crumb-current');
  try {
    await browse.getByRole('button', { name: 'Retry', exact: true }).press('Enter');
    await expect.poll(() => reads).toEqual([null, null]);
    await expect(browse).toBeFocused();
    await expect(browse).toHaveAttribute('aria-busy', 'true');
    await page.keyboard.press('Tab');
    await expect(crumb).toBeFocused();
  } finally {
    release.resolve();
  }
  await expect(browse.getByText('Accepted title', { exact: true })).toBeVisible();
  await expect(crumb).toBeFocused();
  expect(reads).toEqual([null, null]);
});

test('Media Browse keeps loaded titles and retries the failed offset once', async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 720 });
  await page.routeWebSocket('**/*', () => {});
  const reads = [];
  const retry = Promise.withResolvers();
  const items = Array.from({ length: 24 }, (_, index) => ({
    id: 'plex:title-' + index,
    title: 'Fixture title ' + index,
    itemType: 'item',
  }));
  await page.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (isShellRead(pathname)) return route.fulfill({ json: shellAnswer(pathname) });
    if (pathname !== '/api/v1/list/plex/fixture/expand') return route.fulfill({ json: {} });
    const skip = searchParams.get('skip');
    reads.push(skip);
    if (!skip) return route.fulfill({ json: { items, total: 25 } });
    if (reads.length === 2) return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
    await retry.promise;
    return route.fulfill({ json: { items: [{ id: 'plex:final', title: 'Final title', itemType: 'item' }], total: 25 } });
  });

  await page.goto('/media?view=browse&path=plex%2Ffixture');
  const browse = page.getByTestId('browse-view');
  const previous = browse.getByRole('button', { name: 'Play Fixture title 23 here' });
  await expect(previous).toBeVisible({ timeout: 8_000 });
  await previous.focus();
  await expect(browse.getByRole('alert')).toBeVisible({ timeout: 8_000 });
  await expect(previous).toBeFocused({ timeout: 4_000 });
  await expect(browse.getByRole('button', { name: 'Play Fixture title 0 here' })).toBeAttached();
  const retryPage = browse.getByRole('button', { name: 'Retry', exact: true });
  try {
    await retryPage.press('Enter');
    await expect.poll(() => reads).toEqual([null, '24', '24']);
    const waiting = browse.getByRole('button', { name: 'Retrying…', exact: true });
    await expect(waiting).toBeFocused();
    await expect(waiting).toBeDisabled();
    await page.keyboard.press('Enter');
  } finally {
    retry.resolve();
  }
  const finalTitle = browse.getByRole('button', { name: /^Final title/ });
  await expect(finalTitle).toBeFocused();
  await expect(browse.getByRole('alert')).toHaveCount(0);
  expect(reads).toEqual([null, '24', '24']);
});

for (const width of [360, 1280]) {
  test(`a shelf that could not be read keeps its row and says so at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await page.routeWebSocket('**/*', () => {});
    const library = (id, title, type) => ({ id: `plex:library/sections/${id}/all`, title, type, itemType: 'container', sourceType: 'librarySection' });
    const asked = [];
    await page.route('**/api/**', async route => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (isShellRead(pathname)) return route.fulfill({ json: shellAnswer(pathname) });
      if (!pathname.startsWith('/api/v1/list')) return route.fulfill({ json: {} });
      if (/^\/api\/v1\/list\/?$/.test(pathname)) return route.fulfill({ json: { items: ['plex', 'app', 'singalong'].map(id => ({ id: `${id}:`, title: id, itemType: 'container' })), total: 3 } });
      if (pathname === '/api/v1/list/plex') return route.fulfill({ json: { items: [library(6, 'Movies', 'movie'), library(7, 'Sample Documentaries', 'movie'), library(2, 'TV Shows', 'show')], total: 3 } });
      if (searchParams.get('take') === '3' && !pathname.endsWith('/sections/2/all')) {
        asked.push(pathname);
        return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } });
      }
      return route.fulfill({ json: { items: [{ id: 'plex:1', title: 'First', itemType: 'item' }], total: 9 } });
    });
    const said = page.getByText('Couldn’t read this shelf', { exact: true });
    await page.goto('/media?view=browse');
    await expect(said).toHaveCount(2);
    if (process.env.LOADING_SHOTS) await page.screenshot({ path: `${process.env.LOADING_SHOTS}/unread-shelf-${width}.png` });
    for (const words of await said.all()) await expect(words).toBeVisible();
    for (const row of await page.locator('.browse-row--library').all()) {
      const cut = await row.locator('.media-result-title').evaluate(name => name.scrollWidth > name.clientWidth);
      expect(cut).toBe(false);
    }
    await page.goto('/media?view=browse&path=sources');
    await expect(said).toHaveCount(2);
    for (const words of await said.all()) await expect(words).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    // Remembered: another look at the same page asks again only about the shelf that was opened.
    const before = asked.length;
    await page.getByTestId('browse-open-app:').click();
    await page.goBack();
    await expect(said).toHaveCount(2);
    await expect.poll(() => asked.slice(before)).toEqual(['/api/v1/list/app']);
  });
}
