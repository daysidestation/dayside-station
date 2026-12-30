import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 850 } });

// Compare computed styles to the active pack so a future change of house
// fonts or palette flows through Life, including the tools in AppChrome.
async function expectLifeTheme(page) {
  const check = await page.locator('.life-workspace').evaluate(root => {
    const reference = document.createElement('span');
    root.append(reference);
    const expected = (property, token) => {
      reference.style.setProperty(property, 'var(--ds-' + token + ')');
      return getComputedStyle(reference).getPropertyValue(property);
    };
    const title = root.querySelector('h2');
    const tools = document.querySelector('[aria-label="Life tools"]');
    const styles = {
      text: getComputedStyle(root).color === expected('color', 'text-high'),
      body: getComputedStyle(root).fontFamily === expected('font-family', 'font-family'),
      header: getComputedStyle(tools).fontFamily === expected('font-family', 'font-family'),
      heading: getComputedStyle(title).fontFamily === expected('font-family', 'font-heading'),
      sharedControl: tools.classList.contains('ds-touch'),
    };
    reference.remove();
    return styles;
  });
  expect(check).toEqual({ text: true, body: true, header: true, heading: true, sharedControl: true });
}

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
    await expect(page.locator('.life-workspace h2').first()).toBeVisible();
    await expectLifeTheme(page);
    await tools.click();
    await page.getByRole('button', { name: 'Customize Life' }).click();
    await page.getByRole('button', { name: name + ' only', exact: true }).click();
    await page.getByRole('button', { name: 'Save choices' }).click();
    const heading = page.getByRole('heading', { name, exact: true });
    await expect(page).toHaveURL(path);
    await expect(heading).toBeVisible();
    await expectLifeTheme(page);
    await expect(page.getByRole('link', { name: 'Now', exact: true })).toHaveCount(0);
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
