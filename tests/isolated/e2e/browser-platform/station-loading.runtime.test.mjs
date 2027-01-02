import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const auth = { needsSetup: false, householdId: 'test', householdName: 'Test Home',
  user: { sub: 'test', hid: 'test' }, browserAccess: { signedIn: true, apps: ['admin', 'finance'] } };
const me = { householdId: 'test', accountId: 'one', personId: 'one', sessionId: 'one', apps: ['admin'] };
const answers = {
  context: auth, me, setup: { apps: [] }, household: { members: [{ display_name: 'Taylor' }] },
  integrations: { integrations: [{ provider: 'plex', hasAuth: true }] },
  devices: { devices: [{ type: 'display', name: 'Display', id: 'panel' }] },
  screens: { screens: [{ id: 'first', name: 'Hall' }] }, server: { info: [{ key: 'machineUp', value: '3 h' }] },
};

async function open(page, width, name, held, saved = {}) {
  const reads = {};
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const probe = await openHeld(page, { name, width, saved, url: '/', answer: ({ pathname }) => {
    const key = pathname.split('/').at(-1);
    if (!Object.hasOwn(answers, key)) return;
    const index = reads[key] ?? 0;
    reads[key] = index + 1;
    return held[key]?.[index]?.promise ?? answers[key];
  } });
  async function shape(selector) {
    const slot = page.locator(selector + '.ds-slot--loading');
    await expect(slot.locator('.ds-skeleton').first()).toBeVisible({ timeout: 3000 });
    await expect(slot.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
    await expect(slot.locator('.ds-slot__body')).toHaveCSS('opacity', '1');
  }
  let disclosureEnd = 0;
  async function expandHousehold() {
    await expect(page.getByRole('button', { name: 'Test Home' })).toBeVisible();
    await probe.settle();
    await probe.expectNoShift();
    await page.getByRole('button', { name: 'Test Home' }).click();
    await probe.settle();
    // Expanding the mobile disclosure intentionally pushes the directory down.
    // Keep the raw trace and start measuring the answers before any are released.
    const entries = await page.evaluate(() => window.shifts);
    disclosureEnd = entries.length;
    console.log('before releasing household reads', JSON.stringify(entries));
  }
  async function measure(...selectors) {
    const anchors = ['h1', '.launcher-settings-button', '.ds-chrome__tab', ...selectors];
    await probe.settle();
    const before = await probe.places(anchors);
    return async () => {
      await probe.settle();
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
      const delta = anchors.flatMap(key => ['top', 'left'].map(side => Math.abs(before[key][side] - after[key][side])));
      console.log(name, width, 'max movement', Math.max(...delta));
      expect(errors).toEqual([]);
      if (!disclosureEnd) return probe.expectNoShift();
      const changes = await page.evaluate(index => window.shifts.slice(index), disclosureEnd);
      const shift = changes.reduce((sum, entry) => sum + entry.value, 0);
      console.log('household shift after disclosure', shift);
      expect(shift, JSON.stringify(changes)).toBeLessThan(0.05);
    };
  }
  return { shape, measure, reads, expandHousehold };
}

for (const width of [360, 1440]) {
  test('station boot, session and owner change ' + width, async ({ page }) => {
    const context = Promise.withResolvers(), first = Promise.withResolvers(), next = Promise.withResolvers();
    const { shape, measure, reads } = await open(page, width, 'session', { context: [context], me: [first, next] });
    await expect(page.locator('.ds-boot__mark')).toBeVisible();
    await expect(page.locator('#station-theme')).toHaveCount(0);
    context.resolve({ ...auth, sessionMode: 'scoped' });
    await shape('.station-links');
    await expect(page.getByText('No apps are available for this visit.')).toHaveCount(0);
    expect(reads.household).toBeUndefined();
    const check = await measure('.ds-chrome__tab:nth-child(2)');
    first.resolve(me);
    await expect(page.getByText('Test Home')).toBeVisible();
    await check();
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await shape('.station-links');
    await expect(page.locator('.station-household, a[href^="/admin"]')).toHaveCount(0);
    next.resolve({ ...me, accountId: 'two', personId: 'two', sessionId: 'two', apps: [] });
    await expect(page.locator('a.station-launch').first()).toBeVisible();
    await expect(page.locator('.station-household, a[href^="/admin"]')).toHaveCount(0);
    await check();
  });

  test('station retries the session and the independent setup read ' + width, async ({ page }) => {
    const denied = Promise.withResolvers(), retry = Promise.withResolvers(), setup = Promise.withResolvers();
    const { shape, measure } = await open(page, width, 'retry', {
      context: [denied, retry], setup: [setup],
    });
    denied.resolve({ status: 500 });
    await expect(page.locator('.station-status [role=alert]')).toBeVisible();
    await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
    const check = await measure('.ds-chrome__tab:nth-child(2)');
    await page.getByRole('button', { name: 'Retry' }).click();
    await shape('.station-links');
    retry.resolve(auth);
    await shape('.station-setup');
    await check();
    const links = await measure('a.station-launch', '.station-household', '.station-setup');
    setup.resolve({ status: 500 });
    await expect(page.locator('.station-setup [role=alert]')).toBeVisible();
    await links();
    await page.getByRole('button', { name: 'Retry App setup' }).click();
    await expect(page.locator('.station-setup.ds-slot--empty')).toHaveCount(1);
    await links();
  });

  test('setup only holds the directory through an empty answer ' + width, async ({ page }) => {
    const setup = Promise.withResolvers();
    const featuresOff = [{ pages: [], admin: ['/admin/household/members', '/admin/system/integrations'] }];
    const { shape, measure, reads } = await open(page, width, 'setup-only', {
      context: [{ promise: { ...auth, featuresOff } }], setup: [setup],
    });
    await shape('.station-setup');
    const check = await measure('a.station-launch', '.station-trial');
    setup.resolve(answers.setup);
    await expect(page.locator('.station-setup.ds-slot--loading')).toHaveCount(0);
    await check();
    await expect(page.locator('.station-setup.ds-slot--empty')).toHaveCount(1);
    expect(reads.household).toBeUndefined();
    expect(reads.integrations).toBeUndefined();
  });

  for (const onboarding of [false, true]) test('Station Apps delayed setup ' + width + ' onboarding=' + onboarding, async ({ page }) => {
    const setup = Promise.withResolvers(), retry = Promise.withResolvers();
    const { shape, measure, reads } = await open(page, width, 'station-apps', { setup: [setup, retry] }, {
      ['dayside.launcher.v1:' + JSON.stringify(['test', 'test', 'test'])]: JSON.stringify({ start: 'station' }),
    });
    await expect(page.getByRole('region', { name: 'Station Apps' })).toBeVisible();
    await shape('.station-setup');
    const check = await measure('.station-local a.station-launch', '.station-household-name', '.station-setup');
    setup.resolve({ status: 500 });
    await expect(page.locator('.station-setup [role=alert]')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry App setup' }).click();
    await shape('.station-setup');
    await check();
    retry.resolve(onboarding ? { apps: [], onboarding: { step: 'services' } } : answers.setup);
    if (onboarding) await expect(page.getByRole('link', { name: 'Continue setup' })).toBeVisible();
    else await expect(page.locator('.station-setup.ds-slot--empty')).toHaveCount(1);
    expect(reads.setup).toBe(2);
    expect(reads.household).toBeUndefined();
    expect(reads.integrations).toBeUndefined();
    await check();
  });

  for (const status of [401, 403]) test('refused layouts preserve server ' + width + ' status=' + status, async ({ page }) => {
    const layouts = Promise.withResolvers();
    const { shape, measure } = await open(page, width, 'refused', { screens: [layouts] });
    await page.getByRole('button', { name: 'Device Fleet' }).click();
    await shape('.station-layout-rows');
    await expect(page.getByText('3 h')).toBeInViewport();
    const check = await measure('.station-fleet-actions', 'a.station-device', '.station-server h2', '.station-server dd');
    layouts.resolve({ status });
    await expect(page.getByRole('region', { name: 'Screen layouts' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Screen layouts' })).toHaveCount(0);
    await expect(page.getByText('Pair screens')).toHaveCount(0);
    await check();
    await expect(page.locator('.station-layouts[inert]')).toHaveText('');
    await expect(page.locator('.station-layouts-jump[inert]')).toHaveText('');
  });

  for (const reverse of [false, true]) test('household sections ' + width + ' reverse=' + reverse, async ({ page }) => {
    const setup = Promise.withResolvers(), members = Promise.withResolvers(), integrations = Promise.withResolvers();
    const { shape, measure, expandHousehold, reads } = await open(page, width, 'household', {
      setup: [setup], household: [members], integrations: [integrations],
    });
    if (width === 360) await expandHousehold();
    for (const key of ['setup', 'members', 'integrations']) await shape('.station-' + key);
    const check = await measure('.station-household', '.station-members', '.station-integrations', 'a.station-launch');
    expect(reads.setup).toBe(1);
    if (reverse) {
      integrations.resolve(answers.integrations);
      await expect(page.getByText('Plex')).toBeVisible();
    } else setup.resolve({ apps: [{ state: 'unfinished' }] });
    await check();
    members.resolve({ status: 500 });
    await expect(page.locator('.station-members [role=alert]')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry Members' }).click();
    await expect(page.getByText('Taylor')).toBeVisible();
    if (reverse) setup.resolve(answers.setup);
    else integrations.resolve({ integrations: [] });
    await expect(page.getByRole('link', { name: reverse ? 'Plex' : 'Add an integration' })).toBeVisible();
    await expect(page.locator('.station-household .ds-slot--loading')).toHaveCount(0);
    await check();
    await page.setViewportSize({ width: width === 360 ? 1440 : 360, height: 900 });
    await expect(page.getByRole('button', { name: 'Test Home' })).toHaveCount(width === 360 ? 0 : 1);
    expect(reads).toMatchObject({ setup: 1, household: 2, integrations: 1 });
  });

  for (const reverse of [false, true]) test('fleet dependent reads ' + width + ' reverse=' + reverse, async ({ page }) => {
    const devices = Promise.withResolvers(), layouts = Promise.withResolvers(), server = Promise.withResolvers();
    const retry = Promise.withResolvers(), refresh = Promise.withResolvers(), snapshot = Promise.withResolvers();
    const { shape, measure, reads } = await open(page, width, 'fleet', {
      devices: [devices, refresh, { promise: { status: 403 } }], screens: [layouts, retry], server: [server, snapshot],
    });
    await page.getByRole('button', { name: 'Device Fleet' }).click();
    await shape('.station-devices');
    expect(reads.screens).toBeUndefined();
    expect(reads.server).toBeUndefined();
    const toolbar = await measure('.station-fleet-toolbar', '.station-fleet-actions', '.station-fleet-actions a');
    devices.resolve(reverse ? { devices: [] } : answers.devices);
    await shape('.station-layout-rows');
    await shape('.station-snapshot');
    await toolbar();
    const check = await measure('.station-fleet-actions', '.station-layouts h3', '.station-server h2', '.station-server button');
    if (!reverse) server.resolve(answers.server);
    await check();
    layouts.resolve({ status: 500 });
    await expect(page.locator('.station-layouts [role=alert]')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry screen layouts' }).click();
    await shape('.station-layout-rows');
    retry.resolve(reverse ? { screens: [] } : answers.screens);
    await expect(page.getByText(reverse ? 'No saved screen layouts' : 'Hall')).toBeVisible();
    if (reverse) server.resolve(answers.server);
    await expect(page.getByText('3 h')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Refresh server' }).click();
    await page.getByRole('button', { name: 'Refresh devices' }).click();
    const known = page.getByText(reverse ? 'No devices registered.' : 'Display', { exact: true });
    await expect(known).toBeVisible();
    await expect(page.locator('.station-directory .ds-slot--loading')).toHaveCount(0);
    snapshot.resolve({ status: 500 });
    refresh.resolve({ status: 500 });
    await expect(page.locator('.ds-slot__stale')).toHaveCount(2);
    await expect(page.getByText('3 h')).toBeVisible();
    await expect(known).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Refresh devices' }).click();
    await expect(page.locator('.station-devices [role=alert]')).toBeVisible();
    await expect(page.locator('a.station-device, .station-server, .station-layouts')).toHaveCount(0);
  });
}
