import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', timezoneId: 'UTC', viewport: { width: 390, height: 850 } });

// 82e8618433: a period view's title is 'Week', 'Month', ... and gains ' · <date range>' only when
// the read carries dates; these fixtures carry none.
const logDate = '2026-11-22';
const logRetryCases = [
  ...['Week', 'Month', 'Season', 'Year', 'Decade'].map(scope => ({
    label: scope, scope, title: scope, route: '/life/log',
    request: `scope/${scope.toLowerCase()}`,
  })),
  { label: 'direct day', title: 'Nov 22, 2026', route: `/life/log/${logDate}`, request: logDate },
  { label: 'direct category', title: 'Health', route: '/life/log/category/health', request: 'category/health?scope=month' },
];

for (const { label, scope, title, route: url, request } of logRetryCases) {
  test(`Life Log ${label} keeps focus in its read region during Retry`, async ({ page }) => {
    if (!scope) await page.setViewportSize({ width: 1440, height: 850 });
    const member = { username: 'amy', displayName: 'Amy' };
    const path = `/api/v1/life/log/amy/${request}`;
    const pending = Promise.withResolvers();
    const reads = [];
    await page.clock.setFixedTime(new Date(`${logDate}T16:00:00Z`));
    await page.routeWebSocket('**/*', () => {});
    await page.route('**/api/**', async route => {
      const actual = route.request();
      const { pathname, search } = new URL(actual.url());
      if (pathname + search === path) {
        if (reads.push(actual.method()) === 1) {
          return route.fulfill({ status: 409, json: { error: 'Fixture refused this log read' } });
        }
        await pending.promise;
        return route.fulfill({ json: { days: {}, summaries: [] } });
      }
      if (pathname.endsWith('/location')) return route.fulfill({ status: 404, json: { error: 'No location history' } });
      const json = pathname.endsWith('/life/users') ? { users: [member] }
        : pathname.endsWith('/life/user') ? member
        : shellAnswer(pathname);
      return route.fulfill({ json });
    });

    const main = page.getByRole('main');
    const results = main.getByRole('region', { name: 'Log results', exact: true });
    const retry = main.getByRole('button', { name: 'Retry', exact: true });
    const stayFocused = scope === 'Season' ? main.getByRole('button', { name: 'Filters', exact: true })
      : label === 'direct category' ? page.getByRole('link', { name: 'Lifelog', exact: true }) : results;

    try {
      await page.goto(url);
      if (scope && scope !== 'Week') await main.getByLabel('Log time range').selectOption(scope.toLowerCase());
      await retry.press('Enter');
      await expect.poll(() => reads).toEqual(['GET', 'GET']);
      await expect(retry).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
      await expect(results).toBeFocused();
      await expect(results).toHaveAttribute('aria-busy', 'true');
      await expect(results.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
      if (scope) await expect(main.getByLabel('Log time range')).toBeEnabled();
      if (stayFocused !== results) await stayFocused.focus();
    } finally {
      pending.resolve();
    }

    await expect(results.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(results).not.toHaveAttribute('aria-busy', 'true');
    await expect(stayFocused).toBeFocused();
    expect(reads).toEqual(['GET', 'GET']);
  });
}

test('Life Log applies selected categories across day and period views without refetching the same scope', async ({ page }) => {
  const date = '2026-11-19';
  const earlier = '2026-11-18';
  const member = { username: 'amy', displayName: 'Amy' };
  const health = { source: 'weight', category: 'health', text: 'Recorded morning weight' };
  const calendar = { source: 'calendar', category: 'calendar', text: 'Afternoon appointment' };
  const day = {
    date,
    sources: { weight: {}, calendar: {} },
    categories: { health: { weight: {} }, calendar: { calendar: {} } },
    summaries: [health, calendar],
  };
  const days = {
    [earlier]: { sources: { calendar: {} }, categories: { calendar: { calendar: {} } }, summaries: [calendar] },
    [date]: day,
  };
  const base = '/api/v1/life/log/amy';
  const reads = [];

  await page.clock.setFixedTime(new Date(`${date}T16:00:00Z`));
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/life/users') return route.fulfill({ json: { users: [member] } });
    if (path === '/api/v1/life/user') return route.fulfill({ json: member });
    if (path.endsWith('/location')) return route.fulfill({ status: 404, json: { error: 'No location history' } });
    if (path.startsWith(`${base}/`)) {
      reads.push(path);
      return route.fulfill({ json: path === `${base}/${date}` ? day : { days } });
    }
    return route.fulfill({ json: shellAnswer(path) });
  });

  await page.goto('/life/log');
  const main = page.getByRole('main');
  const row = day => main.locator('a.life-day-link').filter({ has: page.locator(`time[datetime="${day}"]`) });
  const activity = (day, sources) => row(day).getByText(`${sources} ${sources === 1 ? 'source' : 'sources'}`, { exact: true });
  const chip = label => main.locator('label').filter({ hasText: new RegExp(`^${label}$`) });
  await expect(activity(date, 2)).toHaveCount(1);
  await expect(activity(earlier, 1)).toHaveCount(1);

  const badges = row(date).locator('.life-source-badge');
  await expect(badges).toHaveText(['Weight', 'Calendar']);
  await expect(badges.locator('svg[aria-hidden="true"]')).toHaveCount(2);
  await expect(row(date)).toHaveCSS('text-decoration-line', 'none');
  await expect(row(date)).not.toContainText(health.text);
  await expect(row(date)).not.toContainText(calendar.text);
  await main.getByRole('button', { name: 'Filters' }).click();
  await chip('Health').click();
  await expect(badges).toHaveText(['Weight']);
  await expect(main.getByRole('checkbox', { name: 'Health' })).toBeChecked();
  await expect(activity(date, 1)).toHaveCount(1);
  await expect(row(earlier)).toHaveCount(0);
  expect(reads).toEqual([`${base}/scope/week`]);

  for (const scope of ['Month', 'Season', 'Year', 'Decade']) {
    await main.getByLabel('Log time range').selectOption(scope.toLowerCase());
    await expect(main.getByRole('heading', { name: scope, exact: true })).toBeVisible();
    await expect(main.locator('summary').getByText('1 source', { exact: true })).toBeVisible();
  }
  expect(reads).toEqual(['week', 'month', 'season', 'year', 'decade'].map(scope => `${base}/scope/${scope}`));

  await main.getByLabel('Log time range').selectOption('week');
  await expect(activity(date, 1)).toHaveCount(1);
  const beforeDay = [...reads];
  await chip('Calendar').click();
  await expect(activity(date, 2)).toHaveCount(1);
  await expect(activity(earlier, 1)).toHaveCount(1);
  await chip('Health').click();

  await main.getByLabel('Log time range').selectOption('day');
  await expect(main.getByLabel('Log time range')).toHaveValue('day');
  await expect(main.getByRole('checkbox', { name: 'Calendar' })).toBeChecked();
  await expect(main.getByText(calendar.text, { exact: true })).toBeVisible();
  await expect(main.getByText(health.text, { exact: true })).toHaveCount(0);
  await chip('Calendar').click();
  await expect(main.getByText(health.text, { exact: true })).toBeVisible();
  expect(reads).toEqual([...beforeDay, `${base}/${date}`]);

  await chip('Calendar').click();
  await expect(main.getByText(health.text, { exact: true })).toHaveCount(0);
  await page.goto(`/life/log/${date}`);
  await expect(main.getByText(health.text, { exact: true })).toBeVisible();
  await expect(main.getByText(calendar.text, { exact: true })).toBeVisible();
  expect(reads).toEqual([...beforeDay, `${base}/${date}`, `${base}/${date}`]);

  await page.goto('/life/log');
  await main.getByRole('button', { name: 'Filters' }).click();
  await chip('Health').click();
  await row(date).click();
  await expect(main.getByText(health.text)).toBeVisible();
  await expect(main.getByText(calendar.text)).toHaveCount(0);
  await main.getByRole('button', { name: 'Show full day' }).click();
  await expect(main.getByText(calendar.text)).toBeVisible();
  await main.getByRole('button', { name: 'Back to timeline' }).click();
  await expect(badges).toHaveText(['Weight']);
  await expect(main.getByRole('checkbox', { name: 'Health' })).toBeChecked();
});

test('Life Log restores a history visit after its period loads and isolates the next member', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 390 });
  const members = [
    { username: 'amy', displayName: 'Amy' },
    { username: 'bob', displayName: 'Bob' },
  ];
  const period = '/api/v1/life/log/amy/scope/month';
  const day = {
    sources: { weight: {}, calendar: {} },
    categories: { health: { weight: {} }, calendar: { calendar: {} } },
  };
  const days = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [
    '2026-11-' + String(index + 1).padStart(2, '0'), day,
  ]));
  const release = Promise.withResolvers();
  let monthReads = 0;
  const origin = new URL(baseURL).origin;
  await page.context().route('**/*', route => (
    new URL(route.request().url()).origin === origin ? route.fallback() : route.abort()
  ));
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/v1/life/users') return route.fulfill({ json: { users: members } });
    if (pathname === '/api/v1/life/user') {
      const user = searchParams.get('username') || 'amy';
      return route.fulfill({ json: members.find(member => member.username === user) });
    }
    if (pathname === period) {
      if (++monthReads === 2) await release.promise;
      return route.fulfill({ json: { days } });
    }
    return route.fulfill({ json: shellAnswer(pathname) });
  });
  await page.clock.setFixedTime(new Date('2026-11-19T16:00:00Z'));

  await page.goto('/life/plan/goals');
  const logTab = page.getByRole('link', { name: 'Lifelog', exact: true });
  await logTab.click();
  const main = page.getByRole('main');
  const scroll = () => main.evaluate(node => node.scrollTop);
  const scope = main.getByLabel('Log time range');
  const health = main.getByRole('checkbox', { name: 'Health' });
  const monthHeading = main.getByRole('heading', { name: 'Month', exact: true });
  const lastWeek = main.getByText(/^Week of /).last();
  await scope.selectOption('month');
  await main.getByRole('button', { name: 'Filters' }).click();
  await main.locator('label').filter({ hasText: /^Health$/ }).click();
  await expect(monthHeading).toBeVisible();
  await expect(scope).toHaveValue('month');
  await expect(health).toBeChecked();
  await lastWeek.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const savedPosition = await scroll();
  expect(savedPosition).toBeGreaterThan(100);

  await logTab.click();
  await expect(scope).toHaveValue('month');
  await expect(health).toBeChecked();
  await expect.poll(scroll).toBe(savedPosition);

  await page.getByRole('link', { name: 'Direction', exact: true }).click();
  await expect(page).toHaveURL(/\/life\/plan\/goals$/);
  await page.goBack();
  try {
    await expect(page).toHaveURL(/\/life\/log$/);
    await expect(scope).toHaveValue('month');
    await expect(health).toBeChecked();
    await expect.poll(() => monthReads).toBe(2);
    await expect(monthHeading).toHaveCount(0);
    await expect.poll(scroll).toBe(0);
  } finally {
    release.resolve();
  }
  await expect(monthHeading).toBeAttached();
  await expect(main.locator('svg title').filter({ hasText: '2026-11-19: 1 sources' })).toHaveCount(1);
  await expect.poll(scroll).toBe(savedPosition);
  await expect(lastWeek).toBeInViewport();

  await page.goForward();
  await expect(page).toHaveURL(/\/life\/plan\/goals$/);
  await logTab.click();
  await expect(scope).toHaveValue('week');
  await main.getByRole('button', { name: 'Filters', exact: true }).click();
  await expect(health).not.toBeChecked();
  await expect.poll(scroll).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/life\/plan\/goals$/);
  await page.goBack();
  await expect(scope).toHaveValue('month');
  await expect(health).toBeChecked();
  await expect.poll(scroll).toBe(savedPosition);

  await page.goBack();
  await expect(page).toHaveURL(/\/life\/plan\/goals$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/life\/log$/);
  await expect(scope).toHaveValue('month');
  await expect(health).toBeChecked();
  await expect.poll(scroll).toBe(savedPosition);

  const switcher = page.getByRole('button', { name: 'Switch household member' });
  await switcher.click();
  await page.getByRole('menuitem', { name: 'Bob' }).click();
  await expect(switcher).toContainText('Bob');
  await expect(scope).toHaveValue('week');
  await main.getByRole('button', { name: 'Filters', exact: true }).click();
  await expect(health).not.toBeChecked();
  await expect.poll(scroll).toBe(0);
});
