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

const adminContext = sub => ({
  needsSetup: false, householdId: 'home', user: { sub, hid: 'home' },
  browserAccess: { signedIn: true, apps: ['admin'] },
});

async function recheck(page, hash = '') {
  await page.evaluate(fragment => {
    const path = location.pathname;
    history.pushState({ key: String(history.length), idx: history.length }, '',
      (path.endsWith('/') ? path.slice(0, -1) : path + '/') + fragment);
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  }, hash);
}

for (const width of [360, 1440]) {
  for (const route of routes.filter(({ id }) => ['DevicesIndex', 'ArtLibrary'].includes(id))) {
    test(`${route.id} replaces a held secondary read on each account change at ${width}`, async ({ page }) => {
      const art = route.id === 'ArtLibrary';
      const reads = [];
      const pending = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
      let visit = 0;
      const probe = await openHeld(page, {
        name: route.id, url: route.url, width,
        answer: ({ pathname }) => {
          if (pathname.endsWith('/auth/context')) return adminContext(visit === 1 ? 'second' : 'first');
          if (pathname.endsWith(route.main)) return route.loaded;
          if (pathname.endsWith(art ? route.other : '/household/devices')) {
            reads.push(visit);
            return pending[visit].promise;
          }
          if (!art && pathname.endsWith(route.other)) return { stations: [{
            host: 'fixture', online: true, equipment: [{ key: 'usb', label: 'Receiver', kind: 'usb', name: null }],
          }] };
        },
      });
      const answer = index => art ? { parsed: { quickTags: Array.from({ length: index + 1 }, (_, i) => String(i)) } }
        : { devices: [{ id: 'fixture', name: 'station' + index }] };
      try {
        for (; visit < 3; visit++) {
          if (visit) await recheck(page);
          await expect.poll(() => reads.slice()).toEqual(Array.from({ length: visit + 1 }, (_, i) => i));
          await expect(page.getByText(route.known, { exact: true })).toBeVisible();
          if (art) await expect(page.locator('.art-library__settings .ds-skeleton').first()).toBeVisible();
          else if (await page.locator('.devices__stations details:not([open])').count()) {
            await page.locator('.devices__stations summary').click();
          }
          if (visit === 1) {
            pending[0].resolve(answer(0));
            await probe.settle();
            await expect(page.locator('body')).not.toContainText(art ? '1–1 quick-tag' : 'station0');
          }
        }
        pending[2].resolve(answer(2));
        await expect(page.locator('body')).toContainText(art ? '1–3 quick-tag' : 'station2');
        pending[1].resolve(answer(1));
        await probe.settle();
        await expect(page.locator('body')).toContainText(art ? '1–3 quick-tag' : 'station2');
        await expect(page.locator('body')).not.toContainText(art ? '1–2 quick-tag' : 'station1');
      } finally { pending.forEach(read => read.resolve({})); }
    });
  }

  test(`Health Coach waits for each household's mass unit at ${width}`, async ({ page, browserName }) => {
    let visit = 0;
    const units = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
    const probe = await openHeld(page, {
      name: 'GoalsForm', url: '/admin/agents/health-coach#config', width,
      answer: ({ pathname }) => {
        if (pathname.endsWith('/auth/context')) return { ...adminContext('same'), householdId: visit === 1 ? 'other' : 'home' };
        if (pathname.endsWith('/admin/household')) return { members: [{ username: 'fixture' }] };
        if (pathname.endsWith('/goals')) return { parsed: { weight: { target_lbs: 150 }, nutrition: { daily_calories: 1800 + visit } } };
        if (pathname.endsWith('/program-state')) return { parsed: { program: null } };
        if (pathname.endsWith('/health/context')) return units[visit].promise;
      },
    });
    try {
      for (; visit < 3; visit++) {
        if (visit) await recheck(page, '#config');
        const calorie = page.getByLabel('Daily calorie target');
        await expect(calorie).toHaveValue(String(1800 + visit));
        await probe.settle();
        await expect(page.getByLabel(/Weight target/)).toHaveCount(0);
        const before = await calorie.boundingBox();
        await page.evaluate(() => { window.shifts = []; });
        units[visit].resolve({ units: { mass: visit === 1 ? 'lb' : 'kg' } });
        await expect(page.getByLabel(visit === 1 ? 'Weight target (lbs)' : 'Weight target (kg)')).toBeVisible();
        await probe.settle();
        const after = await calorie.boundingBox();
        const movement = Math.max(Math.abs(before.y - after.y), Math.abs(before.x - after.x));
        console.log('GoalsForm', width, 'movement', movement);
        expect(movement).toBeLessThanOrEqual(8);
        if (browserName === 'chromium') await probe.expectNoShift();
      }
    } finally { units.forEach(unit => unit.resolve({})); }
  });
}

async function retained(probe, controls, count = 1) {
  await expect(controls).toHaveCount(count);
  await probe.settle();
  const nodes = await controls.elementHandles();
  const positions = () => Promise.all(nodes.map(node => node.boundingBox()));
  const before = await positions();
  return async () => {
    await probe.settle();
    const after = await positions();
    const shift = Math.max(...after.flatMap((box, index) =>
      ['x', 'y'].map(axis => Math.abs(before[index][axis] - box[axis]))));
    console.log('retained controls', nodes.length, 'movement', shift);
    expect(shift).toBeLessThanOrEqual(8);
  };
}

for (const width of [360, 1440]) {
  for (const count of [1, 12, 100]) test(`fleet controls with ${count} tablets at ${width}`, async ({ page }) => {
    const fleet = routes.find(route => route.id === 'DevicesIndex');
    const devices = Array.from({ length: count }, (_, i) => ({ ...fleet.loaded.devices[0], id: 'tablet' + i }));
    let list = Promise.withResolvers();
    const equipment = Promise.withResolvers();
    const probe = await openHeld(page, { name: 'fleet controls', url: fleet.url, width, answer: ({ pathname }) => {
      if (pathname.endsWith(fleet.main)) return list.promise;
      if (pathname.endsWith(fleet.other)) return equipment.promise;
    } });
    await expect(page.locator(fleet.slot + '.ds-slot--loading')).toBeVisible();
    const controls = page.locator('.devices__links :is(a, button), .devices__tabs button, .devices__find input');
    const check = await retained(probe, controls, 9);
    equipment.resolve(fleet.extra);
    await expect(page.locator('.devices__stations .ds-slot--empty')).toHaveCount(1);
    await check();
    if (count === 100) {
      list.resolve({ status: 500 });
      const retry = page.locator(fleet.slot).getByRole('button', { name: 'Retry' });
      await expect(retry).toBeVisible();
      await check();
      list = Promise.withResolvers();
      await retry.evaluate(button => button.click());
      await expect(page.locator(fleet.slot + '.ds-slot--loading')).toBeVisible();
      await check();
    }
    list.resolve({ devices });
    const tabs = page.locator('.devices__tabs button');
    await expect(tabs.locator('span')).toHaveText([String(count), String(count), '0', '0', '0']);
    await check();
    await probe.expectNoShift();
    await tabs.first().focus();
    for (const button of await tabs.all()) {
      await expect(button).toBeFocused();
      await expect(button).toBeInViewport({ ratio: 1 });
      expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.keyboard.press('Tab');
    }
  });

  for (const first of ['goals', 'program-state']) test(`coach documents ${first} first at ${width}`, async ({ page }) => {
    const docs = { goals: Promise.withResolvers(), 'program-state': Promise.withResolvers() };
    const unit = Promise.withResolvers();
    let context = unit.promise;
    const probe = await openHeld(page, { name: 'coach documents', url: '/admin/agents/health-coach#config', width,
      answer: ({ pathname }) => {
        if (pathname.endsWith('/auth/context')) return adminContext('same');
        if (pathname.endsWith('/admin/household')) return { members: [{ username: 'fixture' }] };
        if (pathname.endsWith('/health/context')) return context;
        return docs[pathname.split('/').at(-1)]?.promise;
      },
    });
    await expect(page.locator('[aria-label="Loading configuration"]')).toHaveCount(2);
    const second = first === 'goals' ? 'program-state' : 'goals';
    const selector = page.getByLabel('User:');
    const checkHeader = await retained(probe, selector);
    await page.evaluate(() => { window.shifts = []; });
    docs[first].resolve({ parsed: {} });
    const calories = page.getByLabel('Daily calorie target');
    const clear = page.getByRole('button', { name: 'Clear Program' });
    const sibling = first === 'goals' ? calories : clear;
    await expect(sibling).toBeVisible();
    await checkHeader();
    const check = await retained(probe, sibling);
    docs[second].resolve({ status: 500 });
    await expect(page.getByRole('alert')).toBeVisible();
    await check();
    docs[second] = Promise.withResolvers();
    await page.getByRole('button', { name: 'Retry' }).evaluate(el => el.click());
    await expect(page.locator('[aria-label="Loading configuration"]')).toHaveCount(1);
    await check();
    docs[second].resolve({ parsed: {} });
    await expect(clear).toBeVisible();
    await expect(calories).toBeVisible();
    await check();
    await checkHeader();
    const fields = await retained(probe, calories.or(clear), 2);
    unit.resolve(Response.json(null));
    await expect(page.getByRole('alert')).toBeVisible();
    await fields();
    context = { units: { mass: 'kg' } };
    await page.getByRole('button', { name: 'Retry' }).evaluate(el => el.click());
    await expect(page.getByLabel('Weight target (kg)')).toBeVisible();
    await fields();
    await probe.expectNoShift();
  });

  test(`coach cached unit recheck at ${width}`, async ({ page }) => {
    const refresh = Promise.withResolvers();
    let reads = 0;
    const probe = await openHeld(page, { name: 'weight refresh', url: '/admin/agents/health-coach#config', width,
      answer: ({ pathname }) => {
        if (pathname.endsWith('/auth/context')) return adminContext('same');
        if (pathname.endsWith('/admin/household')) return { members: [{ username: 'fixture' }] };
        if (pathname.endsWith('/health/context')) return ++reads === 2 ? refresh.promise : { units: { mass: 'kg' } };
        if (/\/(goals|program-state)$/.test(pathname)) return { parsed: {} };
      },
    });
    const weight = page.getByLabel('Weight target (kg)');
    await expect(weight).toBeVisible();
    const visit = path => page.evaluate(url => {
      history.pushState({ key: String(history.length), idx: history.length }, '', url);
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, path);
    await visit('/admin/household/devices');
    await expect(page.locator('.devices__head h1')).toBeVisible();
    await visit('/admin/agents/health-coach#config');
    await expect.poll(() => reads).toBe(2);
    await expect(weight).toBeVisible();
    const calories = page.getByLabel('Daily calorie target');
    await calories.fill('1950');
    const check = await retained(probe, calories.or(weight).or(page.getByRole('button', { name: 'Clear Program' })), 3);
    await page.evaluate(() => { window.shifts = []; });
    refresh.resolve({ status: 500 });
    await expect(page.locator('.ds-slot__stale')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => reads).toBe(3);
    await expect(page.locator('.ds-slot__stale')).toHaveCount(0);
    await expect(calories).toHaveValue('1950');
    await check();
    await probe.expectNoShift();
  });
}
