import { expect, test } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block' });

async function install(page) {
  const member = { username: 'amy', displayName: 'Amy' };
  const cards = ['email', 'todo'].map(kind => ({
    cardId: kind, kind, status: 'open', step: 'unsure', display: { title: 'Pending ' + kind },
  }));
  const reads = [];
  const answers = new Map([
    ['/life/users', { users: [member] }], ['/life/user', member], ['/life/plan/', { goals: [] }],
    ['/triage/summary', { enrolled: true, mode: 'live' }], ['/triage/session', { cards }],
    ['/life/log/amy/range', { days: {} }],
  ]);
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url());
    reads.push(pathname);
    return route.fulfill({ json: answers.get(pathname.replace('/api/v1', '')) ?? shellAnswer(pathname) });
  });
  return reads;
}

for (const width of [390, 1440]) {
  test('Life sections use one navigation pattern across tabs at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await install(page);
    await page.goto('/life/now');
    const mobile = width < 600;
    const nav = page.getByRole('navigation', { name: / sections$/ });
    const picker = nav.getByRole('combobox');
    const current = nav.locator('[aria-current=page]');
    const choose = async label => {
      if (mobile) await picker.selectOption({ label });
      else await nav.getByText(label, { exact: true }).filter({ visible: true }).click();
      if (mobile) await expect(picker.locator('option:checked')).toHaveText(label);
      else await expect(current).toHaveText(label);
    };
    let rail;
    async function tab(name, selected) {
      if (name !== 'Now') await page.getByRole('link', { name, exact: true }).click();
      await expect(nav).toHaveAccessibleName(name + ' sections');
      if (mobile) {
        await expect(picker).toBeVisible();
        await expect(picker.locator('option:checked')).toHaveText(selected);
        await expect(current).toBeHidden();
      } else {
        await expect(picker).toBeHidden();
        await expect(current).toBeVisible();
        await expect(current).toHaveText(selected);
        const { x, width: size } = await nav.boundingBox();
        rail ??= { x, size };
        expect({ x, size }).toEqual(rail);
      }
    }
    await tab('Now', 'Today');
    await choose('Inbox');
    await expect(page).toHaveURL(/\/life\/now\/inbox$/);
    await expect(page.getByText('Pending email')).toBeVisible();
    await expect(page.getByText('Pending todo')).toHaveCount(0);
    await choose('To-dos');
    await expect(page.getByText('Pending todo')).toBeVisible();
    await expect(page.getByText('Pending email')).toHaveCount(0);
    await choose('In focus');
    await expect(page.getByRole('region', { name: 'In focus' })).toBeVisible();

    await tab('Lately', 'Overview');
    const range = page.getByLabel('Look back');
    await range.selectOption('30');
    await page.getByRole('button', { name: 'Previous 30 days' }).click();
    const dates = page.locator('.life-lookback h3');
    const period = await dates.textContent();
    await choose('Recent days');
    await expect(range).toHaveValue('30');
    await choose('Reflections');
    await expect(dates).toHaveText(period);
    await expect(page.getByRole('region', { name: 'Start a reflection' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/life\/lately\/days$/);
    await expect(dates).toHaveText(period);

    await tab('Lifelog', 'Timeline');
    await tab('My Story', 'Current chapter');
    for (const group of ['By time', 'By story']) {
      if (mobile) await expect(picker.locator('optgroup[label="' + group + '"]')).toHaveCount(1);
      else await expect(nav.getByRole('group', { name: group })).toBeVisible();
    }
    await choose('Weeklies');
    await choose('Threads');
    await choose('Current chapter');
    await tab('Self', 'Portrait');
    await tab('Direction', 'Goals');
  });
}

test('hidden Life sections redirect before fetching their data and omit single-item navigation', async ({ page }) => {
  const reads = await install(page);
  await page.addInitScript(() => {
    localStorage.setItem('life.modules.v2.local', JSON.stringify(['now', 'lately', 'goals']));
  });
  for (const path of ['now/inbox', 'now/focus', 'lately/days', 'lately/photos', 'lately/reflections']) {
    await page.goto('/life/' + path);
    await expect(page).toHaveURL(new RegExp('/life/' + path.split('/')[0] + '$'));
    await expect(page.getByRole('navigation', { name: / sections$/ })).toHaveCount(0);
  }
  expect(reads.filter(path => /\/(triage|life\/log|life\/plan|content\/query|reviews)\//.test(path))).toEqual([]);
});

for (const width of [320, 390, 1440]) {
  test('Lifelog holds the week through member and source reads at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await install(page);
    const profile = Promise.withResolvers();
    const records = Promise.withResolvers();
    await page.route('**/life/user', async route => {
      await profile.promise;
      return route.fallback();
    });
    await page.route('**/life/log/amy/**', async route => {
      await records.promise;
      const days = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [
        '2026-07-' + (10 + index), { sources: { todoist: [{}], gmail: [{}], checkins: [{}], lastfm: [{}] } },
      ]));
      return route.fulfill({ json: { days, startDate: '2026-07-10', endDate: '2026-07-16' } });
    });
    try {
      await page.goto('/life/log');
      const main = page.getByRole('main');
      const pending = main.locator('.ds-slot--loading .life-log-week');
      await expect(pending.locator('.life-day-link')).toHaveCount(7);
      await expect(pending.locator('.life-week-sources')).toHaveCount(1);
      await expect(main.locator('.ds-slot__fallback')).toHaveCount(0);
      await expect(pending.locator('a, input, button, [tabindex]')).toHaveCount(0);
      profile.resolve();
      const filters = main.getByRole('button', { name: 'Filters' });
      await expect(filters).toBeVisible();
      await expect(pending.locator('.life-day-link')).toHaveCount(7);
      await expect(main.getByRole('link', { name: /Email/ })).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      const before = await filters.boundingBox();
      const firstPlaceholder = await pending.locator('.life-day-link').first().boundingBox();
      await filters.focus();
      records.resolve();
      await expect(main.locator('a.life-day-link')).toHaveCount(7);
      await expect(filters).toBeFocused();
      expect(await filters.boundingBox()).toEqual(before);
      const row = main.locator('a.life-day-link').first();
      expect(Math.abs((await row.boundingBox()).y - firstPlaceholder.y)).toBeLessThanOrEqual(8);
      const table = main.getByRole('table', { name: 'Recorded days' });
      for (const name of ['To-do list', 'Email', 'Check-ins', 'Music log']) {
        await expect(row.getByText(name)).toBeVisible();
        await expect(table.getByRole('rowheader', { name })).toBeVisible();
      }
      await expect(main).not.toContainText(/todoist|gmail|last\.fm/i);
      await expect(main.locator('.life-source-badge [class*="icon-brand-"]')).toHaveCount(0);
      await expect(pending).toHaveCount(0);
    } finally {
      profile.resolve();
      records.resolve();
    }
  });
}
