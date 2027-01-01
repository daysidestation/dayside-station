import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const folds = ['day', 'reading', 'words', 'sentences', 'debriefs', 'coins', 'courses', 'courses/demo', 'history', 'reports', 'operations'];
const unavailable = { status: 503 };
const quiz = [{ id: 'quiz', learnerId: 'sample', title: 'Practice', status: 'pending' }];
const learner = { id: 'sample', name: 'Sample' };

async function hold(page, width, route, target) {
  let gate = Promise.withResolvers();
  const other = Promise.withResolvers();
  const reports = Promise.withResolvers();
  let requests = 0;
  const student = folds.includes(route);
  const url = '/school/teacher/' + (student ? 'students/sample/' : '') + route;
  const probe = await openHeld(page, { name: route, url, width, answer: ({ pathname: path }) => {
    if (path.endsWith('/auth/context')) return { needsSetup: false, householdId: 'test', user: { sub: 'sample', hid: 'test' },
      browserAccess: { signedIn: true, apps: ['instruct', 'admin', 'settings'] } };
    if (/supervision\/bootstrap|device\/config|\/activities$|\/logs?$|\/static\//.test(path)) return;
    if (path.endsWith('/instruct/courses')) return {};
    if (path.endsWith('/teachers')) return { configured: true, teachers: [learner] };
    if (path.endsWith('/roster')) return [learner];
    if (path.endsWith('/instruct/today')) return { studyDay: '2026-12-31', roster: [{ ...learner, reviewCount: 0 }] };
    if (!target || path.includes(target)) {
      requests++;
      return gate.promise;
    }
    if (path.endsWith('/report-card') || path.endsWith('/progress-report')) return reports.promise;
    if (path.endsWith('/lifecycle/review')) return { items: [] };
    if (path.endsWith('/print/pending')) return [];
    return other.promise;
  } });
  page.on('close', () => { gate.resolve(unavailable); other.resolve(unavailable); reports.resolve(unavailable); });
  const anchors = ['.teacher-tools nav', '.teacher-tools nav button:last-child', '.teacher-students',
    ...(student ? ['.teacher-learner-page', '.teacher-day-print-tools', '[data-fold="reading"] button', '[data-fold="operations"] button']
      : ['.teacher-view', '.teacher-panel']),
    ...(route === 'reports' ? ['.teacher-reports__links', '#report-curriculum'] : [])];
  await expect(page.locator(anchors.at(-1)).first()).toBeVisible();
  if (student && route !== 'day') await expect(page.locator('.is-open[data-fold]')).toHaveAttribute('data-fold', route.split('/')[0]);
  if (target === 'instruct/assignments') await page.locator('[data-fold="reading"]').evaluate(node => node.scrollIntoView({ block: 'center' }));
  if (route === 'reports') await page.locator('.teacher-reports__jump').evaluate(node => { node.open = true; });
  await expect.poll(() => requests).toBeGreaterThan(0);
  await probe.settle();
  await expect(page.locator('.ds-slot--loading [aria-hidden=true] :is(button:enabled,input:enabled,a[href],[tabindex="0"])')).toHaveCount(0);
  const before = await probe.places(anchors);
  await page.evaluate(() => { window.shifts.length = 0; });
  return async (answer, trigger) => {
    if (trigger) {
      gate = Promise.withResolvers();
      const previous = requests;
      await trigger();
      await expect.poll(() => requests).toBeGreaterThan(previous);
    }
    if (answer === 'reports') reports.resolve(unavailable);
    else gate.resolve(answer);
    await probe.settle();
    const after = await probe.places(anchors);
    probe.expectStill(before, after);
    console.log(route, width, 'maximum movement', Math.max(...anchors.flatMap(key =>
      ['top', 'left'].map(side => Math.abs(after[key][side] - before[key][side])))));
    await probe.expectNoShift();
  };
}

for (const width of [360, 1440]) {
  for (const route of [...folds, 'dashboard', 'queue']) test(`${route} simultaneous failures at ${width}`, async ({ page }) => {
    const release = await hold(page, width, route);
    await release(unavailable);
    await expect(page.getByText(/Action-queue totals unavailable/)).toBeVisible();
  });

  test(`assignment retry at ${width}`, async ({ page }) => {
    const release = await hold(page, width, 'day', 'instruct/assignments');
    await release(unavailable);
    const region = page.locator('.instruct-assignment-list');
    const retry = region.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeInViewport();
    await release({ participantId: 'sample', assignments: [] }, () => retry.click());
    await expect(region.locator('.ds-slot--loading, [role=alert]')).toHaveCount(0);
  });

  test(`periods retry at ${width}`, async ({ page }) => {
    const release = await hold(page, width, 'reports', '/periods');
    await release(unavailable);
    const retry = page.locator('.teacher-reports__selector').getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await release([], () => retry.click());
    await expect(page.getByText(/No academic periods configured/)).toBeVisible();
  });

  for (const populated of [false, true]) {
    test(`day assignments populated=${populated} at ${width}`, async ({ page }) => {
      const release = await hold(page, width, 'day', 'instruct/assignments');
      await release({ participantId: 'sample', assignments: populated
        ? [{ key: 'item', runId: 'run', title: 'Practice', position: 1, state: 'ready' }] : [] });
      await expect(page.locator('[aria-label="Instruct assignments"]')).toHaveCount(Number(populated));
    });
    test(`reports periods populated=${populated} at ${width}`, async ({ page }) => {
      const release = await hold(page, width, 'reports', '/periods');
      await release(populated ? [{ periodId: 'term', label: 'Fall', startsAt: '2026-08-01', endsAt: '2026-12-31' }] : []);
      await expect(populated ? page.getByLabel('Period', { exact: true }) : page.getByText(/No academic periods configured/)).toBeVisible();
      if (populated) {
        const sections = page.locator('#report-grades, #report-pacing');
        await expect(sections.locator('.ds-slot--loading')).toHaveCount(2);
        await release('reports');
        await expect(sections.getByRole('alert')).toHaveCount(2);
      }
    });
  }
  for (const route of ['dashboard', 'queue']) test(`${route} late quiz at ${width}`, async ({ page }) => {
    const release = await hold(page, width, route, '/quiz-requests');
    await release(quiz);
    const badge = page.getByLabel('1 items waiting');
    await expect(badge).toBeVisible();
    await release(unavailable, () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))));
    await expect(badge).toBeVisible();
    if (route === 'dashboard') await expect(page.locator('.teacher-backlog-strip')).toBeVisible();
    const retry = page.locator('.teacher-queue-status').getByRole('button', { name: 'Retry' });
    await release([], () => retry.click());
    await expect(retry).toHaveCount(0);
    await expect(badge).toHaveCount(0);
  });
}
