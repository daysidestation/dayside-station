import { expect, test } from '@playwright/test';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const goals = { targetWeightLbs: 170, weeklyRateLbs: 0.5, budgetFloor: 1600 };
const day = { date: '2026-09-10', budget: 2000, food: 1500, exercise: 300, remaining: 800, status: 'under' };
const weights = { '2026-09-10': { date: '2026-09-10', lbs: 170.9, measurement: 170.9, lbs_adjusted_average: 171.6 } };

async function interceptHealth(page, handleRead) {
  await page.clock.setFixedTime(new Date('2026-09-10T18:00:00Z'));
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const resource = url.pathname.endsWith('/health/weight') ? 'weight'
      : url.pathname.endsWith('/health/goals') ? 'goals'
        : url.pathname.includes('/health/budget/') ? 'budget' : null;
    const json = isShellRead(url.pathname) ? shellAnswer(url.pathname)
      : url.pathname.endsWith('/health/context') ? { userId: 'alice' }
        : { weight: weights, goals: { goals }, budget: { days: [day] } }[resource] ?? {};
    return handleRead(route, { resource, url, json });
  });
}

for (const [resource, label] of [['budget', 'Budget history'], ['weight', 'Weight history']]) {
  test(`Health balance history keeps focus through a ${label} Retry`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 850 });
    const pending = Promise.withResolvers();
    let state = 'failing';
    const held = [];
    const methods = new Set();
    await interceptHealth(page, async (route, read) => {
      if (read.resource) methods.add(route.request().method());
      if (read.resource === resource) {
        if (state === 'failing') return route.fulfill({ status: 400, json: { error: 'Temporarily unavailable' } });
        held.push(read.url.pathname + read.url.search);
        await pending.promise;
      }
      return route.fulfill({ json: read.json });
    });

    await page.goto('/health/progress');
    const region = page.getByRole('region', { name: 'Daily calorie balance', exact: true });
    await expect(region.getByText(`${label} failed to load`, { exact: true })).toBeVisible();
    state = 'pending';
    try {
      await region.getByRole('button', { name: 'Retry', exact: true }).press('Enter');
      await expect.poll(() => held.length).toBeGreaterThan(0);
      await expect(region).toBeFocused();
      await expect(region).toHaveAttribute('aria-busy', 'true');
    } finally {
      pending.resolve();
    }
    await expect(region).not.toHaveAttribute('aria-busy', 'true');
    await expect(region.getByText(`${label} failed to load`, { exact: true })).toHaveCount(0);
    await expect(region).toBeFocused();
    expect([...methods]).toEqual(['GET']);
  });
}

test('Health keeps the Goals draft when a Coach answer refreshes the goals behind it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  const answer = Promise.withResolvers();
  let goalReads = 0;
  await interceptHealth(page, (route, read) => {
    if (read.resource === 'goals' && ++goalReads > 1) return route.fulfill({ status: 409, json: { error: 'Refresh unavailable' } });
    return route.fulfill({ json: read.json });
  });
  await page.route('**/agents/health-coach/run-stream', async route => {
    await answer.promise;
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","text":"Fixture answer"}\n\ndata: {"type":"done"}\n\n',
    });
  });

  await page.route('**/health/nutrition/cleanup', route => route.fulfill({ json: { settings: {}, runs: [], questions: [] } }));
  await page.goto('/health/coach');
  const coach = page.getByRole('dialog', { name: 'Health Coach', exact: true });
  await coach.getByPlaceholder(/^Ask…/).fill('Review fixture progress');
  await coach.getByRole('button', { name: 'Send message' }).click();
  await coach.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Health settings', exact: true }).click();
  await page.getByRole('button', { name: 'Edit goals' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit goals', exact: true });
  const draft = sheet.getByRole('textbox', { name: 'Target weight', exact: true });
  await draft.fill('163');
  const readsBefore = goalReads;
  answer.resolve();
  await expect.poll(() => goalReads).toBeGreaterThan(readsBefore);
  await expect(draft).toHaveValue(/163/);
  await expect(draft).toBeFocused();
  await expect(sheet.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});
