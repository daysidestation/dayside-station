import { test, expect } from '@playwright/test';

const pack = (packId, category, bytes, installed = false) => ({ packId, version: '1', category, bytes, installed, reason: null });

async function open(page, routes) {
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await page.route('**/supervision/bootstrap', route => route.fulfill({ json: { enabled: false } }));
  await page.route('**/api/v1/auth/context', route => route.fulfill({ json: { needsSetup: false, isLocal: true, householdName: 'Fixture' } }));
  for (const [path, handler] of routes) await page.route(`**/api/v1/admin/starter-library/packs${path}`, handler);
  const claims = Buffer.from(JSON.stringify({ sub: 'grown', roles: ['sysadmin'], apps: ['*'], exp: 4e9 })).toString('base64url');
  await page.addInitScript(token => localStorage.setItem('ds_token', token), `e30.${claims}.x`);
  await page.goto('/admin/household/starter-library');
}

test('a pack is reviewed, installed and turned off', async ({ page }, info) => {
  let installed = false;
  const posts = [];
  await open(page, [
    ['', route => route.fulfill({ json: { revision: 1, packs: [pack('films', 'film', 52_400_000, installed), pack('piano-intro', 'piano', 820_000)] } })],
    ['/preview', route => { posts.push(route.request().postDataJSON()); return route.fulfill({ json: {
      reviewId: '1.' + 'a'.repeat(64), packs: [pack('films', 'film', 52_400_000)], requires: [], downloadBytes: 52_400_000, canInstall: true,
      credits: [{ assetId: 'film', attribution: 'Synthetic Workshop', license: 'CC-BY-4.0' }] } }); }],
    ['/install', route => { posts.push(route.request().postDataJSON()); installed = true;
      return route.fulfill({ json: { status: 'installed', results: [{ packId: 'films', status: 'installed' }] } }); }],
    ['/films/disable', route => { installed = false; return route.fulfill({ json: { disabled: true } }); }],
  ]);
  await expect(page.getByText('Film · 52.4 MB')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Films' }).check();
  await page.getByRole('button', { name: 'Review 1 selected' }).click();
  await expect(page.getByText('Download: 52.4 MB.')).toBeVisible();
  await page.getByText('Licenses and credits').click();
  await expect(page.getByText('Synthetic Workshop')).toBeVisible();
  await page.screenshot({ path: info.outputPath('review.png') });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.screenshot({ path: info.outputPath('review-phone.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(page.getByRole('status').getByText('Films: installed')).toBeVisible();
  await page.getByRole('button', { name: 'Turn off Films' }).click();
  await expect(page.getByRole('checkbox', { name: 'Films' })).not.toBeChecked();
  expect(posts).toEqual([{ ids: ['films'] }, { ids: ['films'], reviewId: '1.' + 'a'.repeat(64) }]);
});

test('a station without a library says so', async ({ page }) => {
  await open(page, [['', route => route.fulfill({ status: 404, json: { error: 'Not found' } })]]);
  await expect(page.getByText('No Starter Library is set up on this station.')).toBeVisible();
});
