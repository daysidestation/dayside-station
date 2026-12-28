import { expect, test } from '@playwright/test';
import { shellAnswer } from './adminShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 850 } });

const base = '/api/v1/admin/content/agendas';
const calendar = { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' };
const responses = {
  [base]: { series: [
    { document: { schema: 'agenda-series/v2', series_id: 'family', title: 'Fixture family agenda', status: 'active', calendar } },
    { document: { schema: 'agenda-series/v2', series_id: 'old', title: 'Fixture old agenda', status: 'archived', calendar } },
  ] },
};

test('Admin Agendas cancels its pending series list when leaving the index, and lists cards on return', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const requests = [];
  const canceled = [];
  let held = null;
  let reopened = false;

  await page.context().route('**/*', route => (
    new URL(route.request().url()).origin === origin ? route.fallback() : route.abort()
  ));
  await page.routeWebSocket('**/*', () => {});
  page.on('requestfailed', request => {
    if (held?.request() === request) canceled.push(new URL(request.url()).pathname);
  });
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === base || path.startsWith(`${base}/`)) {
      requests.push(`${request.method()} ${path}`);
      if (request.method() !== 'GET' || !(path in responses)) return route.fulfill({ status: 405 });
      if (!reopened) {
        held = route;
        return;
      }
      return route.fulfill({ json: responses[path] });
    }
    return route.fulfill({ json: shellAnswer(path) });
  });

  await page.goto('/admin/content/agendas');
  await expect(page.getByLabel('Loading agendas')).toBeVisible();
  await expect.poll(() => held !== null).toBe(true);
  await page.getByRole('link', { name: 'Devices', exact: true }).click();
  await expect(page).toHaveURL('/admin/household/devices');
  await expect.poll(() => canceled).toEqual([base]);
  await held.fulfill({ json: responses[base] }).catch(() => {});

  reopened = true;
  await page.goBack();
  await expect(page).toHaveURL('/admin/content/agendas');
  const card = page.getByTestId('agenda-card-family');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Fixture family agenda');
  await expect(card).toContainText('Sundays');
  await expect(page.getByRole('button', { name: 'New Agenda' })).toBeVisible();
  await expect(page.getByTestId('agenda-card-old')).toHaveCount(0);
  await page.getByTestId('agendas-archived-toggle').click();
  await expect(page.getByTestId('agenda-card-old')).toBeVisible();
  expect(requests).toEqual([`GET ${base}`, `GET ${base}`]);
});
