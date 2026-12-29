import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';
import { signIn } from './feed-session.fixture.mjs';

test.use({ serviceWorkers: 'block' });

for (const width of [390, 1440]) {
  test('Scroll hands off to Notes without checking annotations or showing the editor at ' + width, async ({ page }) => {
    await signIn(page);
    await page.setViewportSize({ width, height: 850 });
    const calls = [];
    const article = {
      id: 'reddit:story', title: 'Sky & sea', link: 'https://example.org/sky', body: 'null',
      source: 'reddit', tier: 'wire', contentType: 'article', state: { isRead: true },
      meta: { sourceName: 'Space', sourceIcon: 'https://yt3.ggpht.com/avatar' },
    };
    await page.routeWebSocket('**/*', () => {});
    await page.route('https://yt3.ggpht.com/avatar', route => route.abort());
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/annotations') || path.includes('/feed/icon')) calls.push(path);
      if (path.endsWith('/scroll/sessions')) return route.fulfill({ json: { items: [article], sessionId: 'fixture', hasMore: false } });
      if (path.includes('/feed/detail/')) return route.fulfill({ json: { sections: [{ type: 'article', data: { html: '<p>Article body</p>' } }] } });
      return route.fulfill({ json: shellAnswer(path) });
    });
    await page.goto('/feed/scroll');
    const card = page.locator('.scroll-item-wrapper');
    await expect(card.locator('.feed-source-initial')).toHaveText('S');
    await expect(card).not.toContainText('null');
    await expect(page.getByText('Why shown')).toHaveCount(0);
    await card.getByRole('button', { name: /More actions/ }).click();
    await page.getByRole('menuitem', { name: 'Why shown' }).click();
    await expect(card.getByRole('group', { name: 'Tune Space' })).toBeVisible();
    await card.getByRole('button', { name: /Open: Sky/ }).click();
    const detail = page.locator('.detail-view');
    await expect(detail.getByText('Article body')).toBeVisible();
    await expect(detail.getByRole('textbox')).toHaveCount(0);
    await expect(detail.getByText(/Offline check|Notes & highlights|Download/i)).toHaveCount(0);
    await detail.getByRole('button', { name: 'More', exact: true }).click();
    const href = await page.getByRole('menuitem', { name: 'Create note' }).getAttribute('href');
    const draft = new URL(href, page.url());
    expect(draft.pathname).toBe('/notes');
    expect(draft.searchParams.get('new')).toContain('Sky & sea\nSpace\nhttps://example.org/sky');
    expect(calls).toEqual([]);
  });
}
