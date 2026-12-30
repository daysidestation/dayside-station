import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 850 }, timezoneId: 'UTC' });

const member = { username: 'amy', displayName: 'Amy' };
const today = '2026-12-28';
const allDays = [0, 1, 2, 3, 4, 5, 6];
const plan = '/api/v1/life/plan/';
const unpinned = { id: 'garden', name: 'Grow herbs', state: 'committed' };

async function installGoals(page, goal) {
  const writes = [];
  const claims = Buffer.from(JSON.stringify({ sub: member.username, exp: 4e9 })).toString('base64url');
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
  await page.addInitScript(token => localStorage.setItem('ds_token', token), `e30.${claims}.x`);
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/api/v1/life/users') return route.fulfill({ json: { users: [member] } });
    if (pathname === '/api/v1/life/user') return route.fulfill({ json: member });
    if (pathname === plan + 'goals' && request.method() === 'GET' && searchParams.get('username') === member.username) {
      return route.fulfill({ json: { goals: [unpinned, goal] } });
    }
    if (pathname === plan + 'goalTracking' && request.method() === 'PATCH') {
      const body = request.postDataJSON();
      writes.push([searchParams.get('username'), body]);
      if (body.tracking) goal.tracking = { ...body.tracking, checkIns: [] };
      else goal.tracking.checkIns = body.done ? [body.date] : [];
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === '/api/v1/health/context') return route.fulfill({ json: { userId: member.username } });
    if (pathname === '/api/v1/health/workouts' && searchParams.get('view') === 'timeline') {
      return route.fulfill({ json: { metric: 'minutes', through: today, recent: [{ date: today, minutes: 18 }] } });
    }
    return route.fulfill({ json: shellAnswer(pathname) });
  });
  return writes;
}

test('Life shows a chosen manual goal in focus until the member checks it off today', async ({ page }) => {
  const goal = { id: 'piano', name: 'Practice piano', state: 'committed' };
  const writes = await installGoals(page, goal);
  await page.goto('/life/plan/goals');
  await page.getByRole('button', { name: 'Tracking for ' + goal.name }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Track with').selectOption('manual');
  await sheet.getByLabel('In focus').selectOption('pending');
  await sheet.getByRole('button', { name: 'Save settings' }).click();
  await expect(sheet).toBeHidden();
  expect(writes).toEqual([['amy', {
    goalId: goal.id, tracking: expect.objectContaining({ source: 'manual', focus: 'pending', days: allDays }),
  }]]);

  await page.goto('/life/now');
  const main = page.getByRole('main');
  await expect(main.getByText(goal.name, { exact: true })).toBeVisible();
  await expect(main.getByText(unpinned.name, { exact: true })).toHaveCount(0);
  await main.getByRole('button', { name: 'Mark ' + goal.name + ' done' }).click();
  await expect.poll(() => writes[1]).toEqual(['amy', { goalId: goal.id, date: today, done: true }]);
  await expect(main.getByText(goal.name, { exact: true })).toHaveCount(0);
  await expect(main.getByText(unpinned.name, { exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test('Life shows today’s exercise minutes on a pinned goal without a manual check-in', async ({ page }) => {
  const goal = {
    id: 'move', name: 'Move each day', state: 'committed',
    tracking: { source: 'exercise', target: 30, focus: 'always', days: allDays },
  };
  const writes = await installGoals(page, goal);
  await page.goto('/life/now');
  const main = page.getByRole('main');
  await expect(main.getByText(goal.name, { exact: true })).toBeVisible();
  await expect(main.getByText('18 of 30 min')).toBeVisible();
  await expect(main.getByText(unpinned.name, { exact: true })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Mark ' + goal.name + ' done' })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('Life picks a single personal reminder and leaves the household report alone', async ({ page }) => {
  const goal = { id: 'routine', name: 'Keep a routine', state: 'ready' };
  const writes = await installGoals(page, goal);
  const reads = [];
  await page.route('**/api/v1/**/entropy', route => {
    reads.push(route.request().url());
    return route.abort();
  });
  await page.route('**/api/v1/entropy', route => route.fulfill({ json: { username: member.username, items: [
    { id: 'walk', name: 'Walk', status: 'yellow', value: 2, label: '2 days ago' },
    { id: 'other', name: 'Other reminder', status: 'red', value: 7, label: '7 days ago' },
  ] } }));
  await page.goto('/life/plan/goals');
  await page.getByRole('button', { name: 'Tracking for ' + goal.name }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Track with').selectOption('entropy');
  await sheet.getByLabel('Reminder', { exact: true }).selectOption('walk');
  await sheet.getByLabel('In focus').selectOption('pending');
  await sheet.getByRole('button', { name: 'Sun', exact: true }).click();
  await sheet.getByRole('button', { name: 'Save settings' }).click();
  await expect(sheet).toBeHidden();
  expect(writes[0][1]).toEqual({ goalId: goal.id, tracking: {
    source: 'entropy', sourceId: 'walk', focus: 'pending', days: [1,2,3,4,5,6],
  } });
  await page.goto('/life/now');
  await expect(page.getByText('2 days ago', { exact: true })).toBeVisible();
  await expect(page.getByText('Other reminder')).toHaveCount(0);
  expect(reads).toEqual([]);
});

test('Life reads only the selected learner’s material progress for the active period', async ({ page }) => {
  const writes = await installGoals(page, {
    id: 'read', name: 'Read together', state: 'committed',
    tracking: { source: 'school', sourceId: 'reader', focus: 'always', days: [1] },
  });
  await page.route('**/school/periods', route => route.fulfill({ json: [
    { periodId: 'term', startsAt: '2026-08-01', endsAt: '2027-01-01' },
  ] }));
  await page.route('**/school/report-card?*', route => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: {
      learnerId: query.get('learnerId'), period: { periodId: query.get('periodId') },
      materials: [{ materialId: 'reader', label: 'Reader', unitsDone: 4, unitTotal: 6 }],
    } });
  });
  await page.goto('/life/now');
  await expect(page.getByText('4 of 6 units', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});
