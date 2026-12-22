import { test, expect } from '@playwright/test';

const question = (id, kind, prompt, extra) => ({ id, kind, prompt, ...extra });
const people = [{ username: 'grown', name: 'Grown Up', adult: true }, { username: 'kid', name: 'Kid', adult: false }];
const app = (id, title, state, extra) => ({ id, title, state, optIn: 'ON', path: `household/${id}/config.yml`, revision: `r-${id}-${state}`, questions: [], answers: { ON: state === 'on' }, ...extra });

test('app setup sends only the visible answers and shows a refusal beside its question', async ({ page }) => {
  const posts = [];
  const school = state => app('school', 'School', state, {
    questions: [question('ON', 'yes-no', 'Use School?'), question('LEARNERS', 'people', 'Who learns?', { when: 'ON' }),
      question('TEACHERS', 'people', 'Who teaches?', { when: 'ON', purpose: 'authority' }),
      question('GOALS', 'yes-no', 'Set goals?', { when: 'ON' }), question('GOAL', 'text', 'Which goal?', { when: 'GOALS' })],
    answers: { ON: state === 'on', LEARNERS: ['kid'], TEACHERS: [], GOALS: false, GOAL: 'hidden' },
  });
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await page.route('**/supervision/bootstrap', route => route.fulfill({ json: { enabled: false } }));
  await page.route('**/api/v1/auth/context', route => route.fulfill({ json: { needsSetup: false, isLocal: true, householdName: 'Fixture' } }));
  await page.route('**/api/v1/admin/setup', route => route.fulfill({
    json: { people, restartRequired: posts.length > 1, apps: [app('zeta', 'Zeta', 'by-hand'), school(posts.length > 1 ? 'on' : 'off')] },
  }));
  await page.route('**/api/v1/admin/setup/school', route => {
    posts.push(route.request().postDataJSON());
    return posts.length === 1
      ? route.fulfill({ status: 400, json: { code: 'invalid_input', field: 'TEACHERS', error: 'Choose at least one person.' } })
      : route.fulfill({ json: { restartRequired: true } });
  });
  const claims = Buffer.from(JSON.stringify({ sub: 'grown', roles: ['sysadmin'], apps: ['*'], exp: 4e9 })).toString('base64url');
  await page.addInitScript(token => localStorage.setItem('ds_token', token), `e30.${claims}.x`);
  await page.goto('/admin/household/setup');

  await page.getByRole('button', { name: /^Zeta/ }).click();
  await expect(page.getByText('under household/zeta/config.yml')).toBeVisible();
  await page.getByRole('button', { name: /^School/ }).click();
  const save = page.getByRole('button', { name: 'Save School' });
  await expect(save).toBeDisabled();
  await page.getByText('Use School?').click();
  await save.click();
  await expect(page.getByText('Choose at least one person.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Who teaches?' }).press('ArrowDown');
  await expect(page.getByRole('option')).toHaveText(['Grown Up']);
  await page.getByRole('option', { name: 'Grown Up' }).click();
  await page.keyboard.press('Escape');
  await save.click();
  await expect(page.getByText('Restart the station to finish applying your changes.')).toBeVisible();
  expect(posts[1]).toEqual({ revision: 'r-school-off', answers: { ON: true, LEARNERS: ['kid'], TEACHERS: ['grown'], GOALS: false } });
});
