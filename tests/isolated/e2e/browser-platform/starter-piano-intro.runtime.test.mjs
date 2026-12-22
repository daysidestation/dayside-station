import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const root = new URL('../../../../__capabilities/starter-library/packs/piano-intro/', import.meta.url);
const [source] = JSON.parse(readFileSync(new URL('pack.json', root))).items;
const documents = new Map();
const assets = source.assets.map(({ id, editionId, path, role, children, mime }) => {
  const body = readFileSync(new URL(path, root));
  const sha256 = createHash('sha256').update(body).digest('hex');
  documents.set(`/api/v1/starter-library/assets/${id}/${sha256}`, body);
  return { id, editionId, role, children, mime, sha256 };
});
const item = { id: 'starter:' + source.id, itemId: source.id, packId: 'piano-intro', version: '1', kind: source.kind,
  reader: source.reader, readerVersion: source.readerVersion, metadata: source.metadata, assets,
  credits: assets.map(({ id, editionId, sha256 }) => ({ assetId: id, editionId, sha256, attribution: 'Fixture credit' })) };

test('the installed Piano course opens from the course wall, plays by touch and closes when turned off', async ({ page }, info) => {
  let on = true;
  const writes = [];
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const request = route.request();
    if (request.method() !== 'GET' && request.url().includes('starter-library')) writes.push(request.url());
    return route.fulfill({ json: {} });
  });
  await page.route('**/supervision/bootstrap', route => route.fulfill({ json: { enabled: false } }));
  await page.route('**/api/v1/auth/context', route => route.fulfill({ json: { needsSetup: false, isLocal: true, householdName: 'Fixture' } }));
  await page.route('**/api/v1/starter-library/items/**', route => on ? route.fulfill({ json: item }) : route.fulfill({ status: 404, body: 'Not Found' }));
  await page.route('**/api/v1/starter-library/assets/**', route => route.fulfill({ contentType: 'application/json', body: documents.get(new URL(route.request().url()).pathname) }));
  await page.route('**/api/v1/piano/users', route => route.fulfill({ json: { users: [{ id: 'player', name: 'Player' }] } }));
  await page.goto('/piano/videos');
  await expect(page.getByRole('link', { name: /Introduction to Piano/ })).toBeVisible({ timeout: 15000 });
  await page.screenshot({ path: info.outputPath('wall.png') });
  await page.getByRole('link', { name: /Introduction to Piano/ }).click({ timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Find middle C' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('intro.png') });
  await page.getByRole('button', { name: 'Middle C', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'One finger per key' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('intro-2.png') });
  on = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('This course is off.')).toBeVisible();
  expect(writes).toEqual([]);
});
