import { test, expect } from '@playwright/test';
import { installStationFixtures } from './fixtures.mjs';

for (const width of [1280, 390]) {
  test('station diagnostics and inherited settings at ' + width + 'px', async ({ context, page }) => {
    await page.setViewportSize({ width, height: 850 });
    await installStationFixtures(context);
    const at = new Date().toISOString();
    const panel = { id: 'panel', name: 'Kitchen panel', type: 'display' };
    const device = { ...panel, usedAt: [], sources: ['panel:screen'], vitals: {},
      connection: { state: 'connected', lastSeenAt: at, detail: 'online' }, software: { state: 'none' } };
    await page.route('**/api/v1/**', route => {
      const send = json => route.fulfill({ json });
      switch (decodeURIComponent(new URL(route.request().url()).pathname)) {
        case '/api/v1/admin/household/devices': return send({ devices: [panel] });
        case '/api/v1/admin/household/devices/panel': return send({ device: panel });
        case '/api/v1/device/config': return send({ stationDefaults: { audio: { ceiling: 0.5 } }, devices: { panel } });
        case '/api/v1/fleet/devices': return send({ ok: true, at, devices: [device] });
        case '/api/v1/device/panel/activities': return send({ deviceId: 'panel', version: 1, revision: 1, activities: [] });
        case '/api/v1/fleet/panel:screen': return send({ logs: { available: true, events: [
          { at, event: 'station.health', station: { kind: 'screen', width: 1920, height: 1080, input: 'keyboard', inputHealth: 'ready' } },
          { at, event: 'station.input', station: { deviceClass: 'keyboard', action: 'select', phase: 'delivered', disposition: 'captured' } },
        ] } });
        default: return route.fallback();
      }
    });
    await page.goto('/admin/household/devices?device=panel');
    await page.getByRole('button', { name: 'Station monitor' }).click({ timeout: 20000 });
    await expect(page.getByText(/1920 × 1080/)).toBeVisible();
    await expect(page.getByText('captured')).toBeVisible();
    await page.getByRole('complementary', { name: 'Kitchen panel' }).getByRole('link', { name: 'Settings', exact: true }).click();
    const preview = page.getByLabel('Preview station type');
    await preview.selectOption('screen');
    await expect(page.getByText(/0\.5 · Fleet/i)).toBeVisible();
    await page.getByLabel('Diagnostics', { exact: true }).selectOption('true');
    const save = page.waitForRequest(request => request.method() === 'PUT' &&
      request.url().endsWith('/admin/household/devices/panel'));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await save).postDataJSON()).toEqual({ station: { diagnostics: true } });
  });
}
