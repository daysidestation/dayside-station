import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 850 } });

const choices = [
  ['Journal', '/life/log/journal', '/api/v1/journalist/journal'],
  ['Goals', '/life/plan/goals', '/api/v1/life/plan/goals'],
  ['Photos', '/life/log/photos', '/api/v1/content/query/search'],
];

for (const [name, path, endpoint] of choices) {
  test('Life remembers ' + name + ' only and redirects disabled destinations before reading them', async ({ page }) => {
    const user = { username: 'amy', displayName: 'Amy' };
    const reads = [];
    await page.routeWebSocket('**/*', () => {});
    await page.route('**/api/**', route => {
      const { pathname } = new URL(route.request().url());
      reads.push(pathname);
      if (pathname === '/api/v1/life/users') return route.fulfill({ json: { users: [user] } });
      if (pathname === '/api/v1/life/user') return route.fulfill({ json: user });
      if (pathname === '/api/v1/journalist/journal') return route.fulfill({ contentType: 'text/markdown', body: '# Journal' });
      if (pathname === '/api/v1/content/query/search') return route.fulfill({ json: { items: [] } });
      if (pathname === '/api/v1/life/plan/goals') return route.fulfill({ json: { goals: [] } });
      return route.fulfill({ json: shellAnswer(pathname) });
    });
    await page.goto('/life/now');
    const tools = page.getByRole('button', { name: 'Life tools' });
    await tools.click();
    await page.getByRole('button', { name: 'Customize Life' }).click();
    await page.getByRole('button', { name: name + ' only', exact: true }).click();
    await page.getByRole('button', { name: 'Save choices' }).click();
    const heading = page.getByRole('heading', { name, exact: true });
    await expect(page).toHaveURL(path);
    await expect(heading).toBeVisible();
    await expect(page.getByRole('link', { name: 'Lately', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search Life' })).toHaveCount(0);

    reads.length = 0;
    const [, disabledPath] = choices.find(([, href]) => href !== path);
    await page.goto(disabledPath);
    await expect(page).toHaveURL(path);
    await expect(heading).toBeVisible();
    await expect.poll(() => reads.includes(endpoint)).toBe(true);
    for (const [, href, hidden] of choices) {
      if (href !== path) expect(reads).not.toContain(hidden);
    }
    expect(reads).not.toContain('/api/v1/triage/summary');
    await tools.click();
    await expect(page.getByRole('button', { name: 'Customize Life' })).toBeVisible();
  });
}
