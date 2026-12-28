import { expect, test } from '@playwright/test';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

const sha256 = 'a'.repeat(64);
const image = '/api/v1/starter-library/assets/wheat/' + sha256;
const metadata = { title: 'Wheat Field', artist: 'Fixture Painter', date: '1889' };
const credits = [{ assetId: 'wheat', attribution: 'Fixture museum', license: 'CC0-1.0' }];
const item = { id: 'starter:art-landscape', itemId: 'art-landscape', kind: 'artwork', reader: 'art', readerVersion: '1', metadata, credits,
  assets: [{ id: 'wheat', role: 'artwork', mime: 'image/svg+xml', sha256, url: image }] };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#d9a441"/><rect width="1200" height="420" fill="#5b8fb9"/><circle cx="950" cy="180" r="80" fill="#fff3c4"/><rect x="8" y="8" width="1184" height="884" fill="none" stroke="#b00" stroke-width="16"/></svg>';

test('an art screen shows the whole installed work with credits and drops it when withdrawn', async ({ page }, info) => {
  let installed = true;
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url());
    if (isShellRead(pathname)) return route.fulfill({ json: shellAnswer(pathname) });
    if (pathname === '/api/v1/screens/fixture') return route.fulfill({ json: { screen: 'fixture', layout: { children: [{ widget: 'art', grow: 1 }] } } });
    if (pathname === '/api/v1/art/featured') {
      return installed ? route.fulfill({ json: { mode: 'single', panels: [{ image, meta: metadata }], starter: { id: item.id, metadata, credits } } })
        : route.fulfill({ status: 503, json: { error: 'No artwork available' } });
    }
    if (pathname.startsWith('/api/v1/starter-library/items/')) return installed ? route.fulfill({ json: item }) : route.fulfill({ status: 404, json: {} });
    if (pathname === image) return route.fulfill({ contentType: 'image/svg+xml', body: svg });
    return route.fulfill({ json: {} });
  });
  await page.goto('/screen/fixture');
  const picture = page.getByTestId('artmode-image');
  await expect(picture).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.artmode__curtain--open')).toBeAttached({ timeout: 10000 });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: info.outputPath('art.png') });
  await page.getByText('Credits', { exact: true }).click();
  await expect(page.getByText(/Fixture museum/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('art-credits.png') });
  installed = false;
  await expect(picture).toHaveCount(0, { timeout: 12000 });
});
