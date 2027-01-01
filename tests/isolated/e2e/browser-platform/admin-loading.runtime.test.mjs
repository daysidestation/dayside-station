import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const failure = { status: 503 };
const routes = [
  {
    id: 'DevicesIndex', url: '/admin/household/devices',
    main: '/fleet/devices', other: '/hardware-names',
    anchors: ['.devices__head h1', '.devices__links button', '.devices__fold h2', '.devices__find input', '.devices__tabs button', 'section[aria-label="Devices"]'],
    slot: 'section[aria-label="Devices"] .ds-slot',
    empty: { devices: [] }, emptyText: 'No devices found',
    loaded: { devices: [{ id: 'tablet', type: 'android-tablet', name: 'Game tablet', connection: { state: 'connected' },
      usedAt: [], vitals: {}, software: { state: 'none' }, sources: [] }] }, known: 'Game tablet', result: '.devices__name',
    extra: { stations: [] },
  },
  {
    id: 'SchoolDevices', url: '/admin/school/virtual-console',
    main: '/devices/status', other: '/devices/captures',
    anchors: ['.school-admin h1', '.school-virtual-console__section-picker select', '.school-admin__heading button', '.school-virtual-console__region > .ds-slot'],
    slot: '.school-virtual-console__region > .ds-slot',
    empty: { status: 404 }, emptyText: 'Virtual device console is off',
    loaded: { devices: { scanner: { present: true, lastScan: { code: 'test-code', device: 'tablet' }, scans: 1 } } },
    known: 'test-code', result: '#virtual-scanner h2', extra: { captures: [] },
  },
  {
    id: 'ArtLibrary', url: '/admin/content/art',
    main: '/art/works', other: '/art/config.yml',
    anchors: ['.art-library__bar input', '.art-library__bar button', '.art-library__legend', '.art-library__content > .ds-slot'],
    slot: '.art-library__content > .ds-slot',
    empty: { works: [] }, emptyText: 'No artwork',
    loaded: { works: [{ id: 'sky', image: '/img/sky.png', meta: { title: 'Sunrise', tags: [] } }] },
    known: 'Sunrise', result: '.art-loupe__title', extra: { parsed: { quickTags: ['sky'] } },
  },
];

for (const width of [360, 1440]) for (const route of routes) for (const first of ['main', 'other']) {
  test(`${route.id} at ${width}, ${first} settles first`, async ({ page, browserName }) => {
    const reads = { main: Promise.withResolvers(), other: Promise.withResolvers() };
    const probe = await openHeld(page, {
      name: route.id, url: route.url, width,
      answer: ({ pathname }) => {
        if (/auth\/context|supervision\/bootstrap|device\/config|\/activities$|\/logs?\b/.test(pathname)) return;
        if (pathname.endsWith(route.main)) return reads.main.promise;
        if (pathname.endsWith(route.other)) return reads.other.promise;
        return {};
      },
    });
    const slot = page.locator(route.slot);
    await expect(slot.locator('.ds-skeleton').first()).toBeVisible();
    await expect(slot.locator('[aria-hidden=true] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
    await probe.settle();
    const before = await probe.places(route.anchors);
    async function check() {
      await probe.settle();
      const after = await probe.places(route.anchors);
      probe.expectStill(before, after);
      console.log(route.id, width, 'movement', Math.max(...route.anchors.flatMap(key =>
        ['top', 'left'].map(side => Math.abs(before[key][side] - after[key][side])))));
    }
    // Retry into an empty page when the main read fails first. Reverse the
    // order with both unavailable, then verify a populated retry and refresh.
    const populated = first === 'other';
    reads[first].resolve(failure);
    await check();
    reads[populated ? 'main' : 'other'].resolve(populated ? failure : route.extra);
    await expect(slot.getByRole('alert')).toBeVisible();
    await check();
    reads.main = Promise.withResolvers();
    reads.other = { promise: Promise.resolve(route.extra) };
    await slot.getByRole('button', { name: 'Retry' }).click();
    await expect(slot.locator('.ds-skeleton').first()).toBeVisible();
    await check();
    reads.main.resolve(populated ? route.loaded : route.empty);
    await expect(slot.getByText(populated ? route.known : route.emptyText, { exact: true })).toBeVisible();
    await check();
    if (!populated && route.id === 'SchoolDevices') {
      reads.main = Promise.withResolvers();
      await page.getByRole('button', { name: 'Refresh', exact: true }).click();
      await check();
      reads.main.resolve(failure);
      await expect(slot.getByText(route.emptyText)).toBeVisible();
      const retry = slot.getByRole('button', { name: 'Retry' });
      await expect(retry).toBeVisible();
      await check();
      reads.main = { promise: Promise.resolve(route.loaded) };
      await retry.click();
      await expect(slot.getByText(route.known, { exact: true })).toBeVisible();
      await check();
    }
    if (populated) {
      const result = await probe.places([route.result]);
      if (route.id === 'ArtLibrary') {
        await page.locator('.art-library__settings').getByRole('button', { name: 'Retry' }).click();
        await expect(page.getByText(/1–1 quick-tag/)).toBeVisible();
      }
      reads.main = Promise.withResolvers();
      if (route.id === 'DevicesIndex') await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      else await page.getByRole('button', { name: 'Refresh', exact: true }).click();
      await check();
      reads.main.resolve(failure);
      await expect(slot.locator('.ds-slot__stale')).toBeVisible();
      await expect(slot.getByText(route.known, { exact: true })).toBeVisible();
      await check();
      probe.expectStill(result, await probe.places([route.result]));
    }
    if (browserName === 'chromium') await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) {
  test(`populated station refresh keeps the fleet still at ${width}`, async ({ page, browserName }) => {
    const devices = routes.find(route => route.id === 'DevicesIndex');
    const equipment = { stations: [{ host: 'tablet', online: true, equipment: [
      { key: 'usb', label: 'Receiver', kind: 'usb', name: null },
    ] }] };
    const held = Promise.withResolvers();
    let answer = equipment;
    const probe = await openHeld(page, {
      name: 'StationEquipment', url: devices.url, width,
      answer: ({ pathname }) => {
        if (pathname.endsWith(devices.main)) return devices.loaded;
        if (pathname.endsWith(devices.other)) return answer;
      },
    });
    const fold = page.locator('.devices__stations');
    await expect(fold.getByText('Station equipment')).toBeVisible();
    await expect(page.locator(devices.slot).getByText(devices.known, { exact: true })).toBeVisible();
    await probe.settle();
    const anchors = [...devices.anchors, '.devices__stations h2', devices.result];
    const before = await probe.places(anchors);
    answer = held.promise;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    held.resolve(failure);
    const retry = fold.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await probe.settle();
    const after = await probe.places(anchors);
    probe.expectStill(before, after);
    console.log('StationEquipment', width, 'movement', Math.max(...anchors.flatMap(key =>
      ['top', 'left'].map(side => Math.abs(before[key][side] - after[key][side])))));
    const title = await fold.locator('summary h2').boundingBox();
    const warning = await fold.getByText('Out of date').boundingBox();
    expect(warning.x).toBeGreaterThanOrEqual(title.x + title.width);
    answer = equipment;
    await retry.click();
    await expect(retry).toHaveCount(0);
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    if (browserName === 'chromium') await probe.expectNoShift();
  });
}
