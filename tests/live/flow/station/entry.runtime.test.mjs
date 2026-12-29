import { test, expect } from '@playwright/test';
import { installStationFixtures } from './fixtures.mjs';

test('starts without hardware', async ({page,context}) => {
  await installStationFixtures(context)
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Web Apps'})).toBeVisible()
  await expect(page.getByRole('button',{name:'Station Apps'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Open a screen in this browser'})).toHaveAttribute('href','/screen')
  await expect(page.getByRole('link',{name:'Set up a screen'})).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})
test('separates station routes, persists launcher settings and opens devices only on demand', async ({ page, context }) => {
  await installStationFixtures(context);
  const fleet = [];
  page.on('request', request => {
    if (request.url().includes('/api/v1/fleet/')) fleet.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Study' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Piano' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Launcher settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Launcher settings' });
  await dialog.getByText('Station Apps', { exact: true }).first().click();
  await dialog.getByRole('button', { name: 'School' }).click();
  await dialog.getByText('Show tile descriptions').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Station Apps' })).toBeVisible();
  await expect(page.locator('.station-launch').first()).toHaveAttribute('href', '/school');
  await expect(page.locator('.station-launch')).toHaveCount(4);
  await expect(page.getByRole('main').locator('a[href^="/app/"], a[href="/study"]')).toHaveCount(0);
  await expect(page.getByText('Start a school session.')).toHaveCount(0);
  expect(fleet).toEqual([]);
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByRole('link', { name: /Kitchen panel/ })).toHaveAttribute('href', '/admin/household/devices?device=panel');
});

test('continues first admin password setup', async ({page,context}) => {
  await installStationFixtures(context,{needsSetup:true,setupAdmin:'sample',browserAccess:{signedIn:false}})
  await page.goto('/')
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByText(/Set up this station.s administrator/)).toBeVisible()
})

test('household actions reflect known counts', async ({ page, context }) => {
  await installStationFixtures(context);
  await page.goto('/');
  await expect(page.getByRole('link', { name: '1 member' })).toHaveAttribute('href', '/admin/household/members');
  await expect(page.getByRole('heading', { name: 'Household', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set up a screen' })).toHaveAttribute('href', '/admin/household/screens');
  await expect(page.getByText('Getting Started')).toHaveCount(0);
});

test('starts setup for a new household', async ({page, context}) => {
  await installStationFixtures(context, {needsSetup:true,newHousehold:true,setupAdmin:null})
  await page.goto('/')
  await expect(page).toHaveURL(/\/setup$/)
})

test('signed-out discovery respects disabled apps and avoids private reads', async ({page, context}) => {
  const privateRequests = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/v1\/(admin\/(household|integrations|setup)|screens|fleet\/(server|devices))$/.test(path)) privateRequests.push(path)
  })
  await installStationFixtures(context, { browserAccess: { signedIn: false }, featuresOff: [{ pages: ['/feed'] }] })
  await page.goto('/')
  await expect(page.getByRole('button',{name:'Sign in'})).toBeVisible()
  await expect(page.getByText('Maple House')).toHaveCount(0)
  await expect(page.locator('a[href="/feed"]')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Server' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Device Fleet' })).toHaveCount(0)
  expect(privateRequests).toEqual([])
})

test('shares a single scoped session with the wordmark', async ({page, context}) => {
  const requests = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/auth/me') requests.push(request.url())
  })
  await installStationFixtures(context, { sessionMode: 'scoped' })
  await page.goto('/')
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible()
  expect(requests).toHaveLength(1)
})

test('offers a retry after a failed public check', async ({page, context}) => {
  await installStationFixtures(context)
  await page.route('**/auth/context', route => route.fulfill({status:503}), {times:1})
  await page.goto('/')
  await expect(page.getByText('Station reachable')).toHaveCount(0)
  await page.getByRole('button', {name:'Retry'}).click()
  await expect(page.getByText('Station reachable')).toBeVisible()
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible()
})

test('keeps a single heading and comfortable mobile targets', async ({page, context}) => {
  await installStationFixtures(context)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Set up a screen' })).toBeVisible()
  expect(await page.locator('a:visible, button:visible').evaluateAll(elements => elements
    .filter(el => el.getBoundingClientRect().height < 44 || el.getBoundingClientRect().right > innerWidth)
    .map(el => el.outerHTML.slice(0,120)))).toEqual([])
})

test('conceals stale household data throughout a recheck', async ({ page, context }) => {
  await installStationFixtures(context)
  await page.goto('/')
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible()
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('**/auth/context', async route => {
    await pending
    await route.fulfill({ json: {
      needsSetup: false, browserAccess: { signedIn: false }, featuresOff: [{ pages: ['/admin'] }],
    } })
  })
  await page.evaluate(() => window.dispatchEvent(new Event('dayside:feature-off')))
  await expect(page.getByText('Checking station…')).toBeVisible()
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toHaveCount(0)
  await expect(page.getByText('Station reachable')).toHaveCount(0)
  release()
  await expect(page.getByText('Station reachable')).toBeVisible()
  await expect(page.locator('a[href="/admin"]')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Household', exact: true })).toHaveCount(0)
})

test('puts the screen trial in reach before the app list on phones', async ({page, context}) => {
  await installStationFixtures(context, { browserAccess: { signedIn: false } })
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/')
  const signIn = page.getByRole('button', { name: 'Sign in' })
  const trial = page.getByRole('link', { name: 'Open a screen in this browser' })
  await expect(trial).toBeInViewport()
  await signIn.focus()
  await page.keyboard.press('Tab')
  await expect(trial).toBeFocused()
  expect((await signIn.boundingBox()).width).toBeGreaterThanOrEqual(44)
})

for (const width of [1440, 390]) {
  test.describe('Station at ' + width, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: width === 390 });
    test('explores from setup, switches from Study, tries a screen and returns', async ({ page, context }) => {
      await installStationFixtures(context);
      await page.goto('/admin/household/setup');
      const link = name => page.getByRole('link', { name, exact: true });
      const launcher = page.getByRole('dialog', { name: 'Dayside Station' });
      await link('Explore Dayside Station').click();
      await expect(link('Station')).toHaveCount(0);
      await page.getByRole('button', { name: 'Dayside Station' }).press('Enter');
      await expect(launcher.getByRole('link', { name: 'Station' })).toHaveAttribute('aria-current', 'page');
      await page.keyboard.press('Escape');
      await expect(launcher).toBeHidden();
      await page.getByRole('main').getByRole('link', { name: 'Study' }).click();
      await expect(page).toHaveURL(/\/study$/);
      const trigger = page.getByRole('button', { name: 'Dayside Study' });
      if (width === 390) await trigger.tap();
      else await trigger.click();
      await launcher.getByRole('link', { name: 'Station' }).click();
      await link('Open a screen in this browser').click();
      await expect(page.getByText('This browser is a screen')).toBeVisible();
      await page.goBack();
      await expect(page.getByRole('heading', { name: 'Web Apps' })).toBeVisible();
    });
  });
}

test('keeps the switcher in the light Station theme', async ({ page, context }) => {
  await installStationFixtures(context);
  await context.addInitScript(() => localStorage.setItem('ds-color-scheme', 'light'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Dayside Station' }).click();
  const surface = node => getComputedStyle(node).getPropertyValue('--ds-surface').trim();
  const dialog = page.getByRole('dialog', { name: 'Dayside Station' });
  expect(await dialog.evaluate(surface)).toBe(await page.locator('#station-theme').evaluate(surface));
});

test('shows a private snapshot and refreshes only on request', async ({ page, context }) => {
  await installStationFixtures(context);
  const reads = [];
  page.on('request', request => {
    if (request.url().includes('/api/v1/fleet/server')) reads.push(new URL(request.url()).pathname);
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByText('18 d 4 h')).toBeVisible();
  await expect(page.getByText('192.0.2.10')).toBeHidden();
  await page.getByText('Technical details').press('Enter');
  await expect(page.getByText('192.0.2.10')).toBeVisible();
  await expect(page.getByText('315 MiB')).toBeVisible();
  expect(reads).toEqual(['/api/v1/fleet/server']);
  await page.getByRole('button', { name: 'Refresh server' }).click();
  await expect.poll(() => reads).toEqual(['/api/v1/fleet/server', '/api/v1/fleet/server']);
});

async function expectPublicDirectory(page) {
  await expect(page.getByRole('heading', { name: 'Web Apps' })).toBeVisible();
  await expect(page.getByRole('link', { name: '1 member' })).toHaveCount(0);
  await expect(page.getByText(/Maple House|Sam\b|^Household$|Getting Started|^Server$|192\.0\.2\.10/)).toHaveCount(0);
  await expect(page.locator('a[href^="/admin"], a[href="/auto"], a[href="/finances"]')).toHaveCount(0);
}

for (const sessionMode of ['legacy', 'scoped']) {
  test(sessionMode + ' guest can cancel or sign in to Station as a member', async ({ page, context }) => {
    await installStationFixtures(context, { sessionMode, browserAccess: null, user: null });
    const privateReads = [];
    const sessionReads = [];
    page.on('request', request => {
      if (request.url().endsWith('/auth/context')) sessionReads.push('context');
      if (request.url().endsWith('/auth/me')) sessionReads.push('me');
      if (/\/api\/v1\/(admin|fleet|screens)\b/.test(request.url())) privateReads.push(request.url());
    });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
    await expect(signIn).toBeVisible();
    await expectPublicDirectory(page);
    await signIn.click();
    await expect(page.getByLabel('Username')).toBeVisible();
    expect(await page.locator('button:visible, input:visible').evaluateAll(elements => elements
      .filter(el => el.getBoundingClientRect().height < 44 || el.getBoundingClientRect().right > innerWidth)
      .map(el => el.outerHTML.slice(0, 120)))).toEqual([]);
    await expect(page.getByText('Maple House')).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expectPublicDirectory(page);

    await signIn.click();
    await page.getByLabel('Username').fill('member');
    await page.getByLabel('Password', { exact: true }).fill('synthetic');
    await page.route('**/auth/context', route => route.fulfill({ json: {
      needsSetup: false, sessionMode, householdName: 'Maple House', householdId: 'fixture',
      user: { sub: 'member', hid: 'fixture' },
    } }));
    if (sessionMode === 'scoped') {
      await page.route('**/auth/session', route => route.fulfill({ headers: { 'X-Dayside-Session-Id': 'new' }, json: {} }));
      await page.route('**/auth/me', route => route.fulfill({ json: {
        householdId: 'fixture', accountId: 'local', personId: 'member', sessionId: 'new', apps: [],
      } }));
    } else {
      await page.route('**/auth/token', route => route.fulfill({ json: { token: 'fixture.e30=.test' } }));
    }
    await signIn.click();
    await expect(page.getByText('Maple House')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('link', { name: 'Study' })).toBeVisible();
    await expect(signIn).toHaveCount(0);
    await expect(page.getByText(/^Household$|Getting Started|^Server$/)).toHaveCount(0);
    expect(privateReads).toEqual([]);
    // Initial entry, cookie proof for scoped login, then one fresh directory check.
    expect(sessionReads).toEqual(sessionMode === 'scoped'
      ? ['context', 'me', 'me', 'context', 'me']
      : ['context', 'context']);

    await page.unroute('**/auth/context');
    await page.unroute('**/auth/me');
    if (sessionMode === 'legacy') {
      const other = await context.newPage();
      await other.route('**/other.html', route => route.fulfill({ contentType: 'text/html', body: '<title>Other tab</title>' }));
      await other.goto('/other.html');
      await other.evaluate(() => localStorage.removeItem('ds_token'));
    } else {
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    }
    await expect(page.getByText(/Explore the apps/)).toBeVisible();
    await expectPublicDirectory(page);
    await expect(signIn).toBeVisible();
  });
}

test('rechecks a scoped account changed in another tab before showing private data', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped' });
  await page.goto('/');
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByText('Server', { exact: true })).toBeVisible();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/auth/me', async route => {
    await pending;
    await route.fulfill({ json: {
      householdId: 'fixture', accountId: 'other', personId: 'member', sessionId: 'new', apps: [],
    } });
  });
  // A cookie change in another tab produces neither pageshow nor a storage event.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Checking station…')).toBeVisible();
  await expectPublicDirectory(page);
  await expect(page.getByRole('button', { name: 'Device Fleet' })).toHaveCount(0);
  await expect(page.locator('a[href*="?device="]')).toHaveCount(0);
  release();
  await expect(page.getByText('Maple House')).toBeVisible();
  await expect(page.getByRole('link', { name: '1 member' })).toHaveCount(0);
  await expect(page.getByText(/Sam\b|^Household$|Getting Started|^Server$/)).toHaveCount(0);
  await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Device Fleet' })).toHaveCount(0);
  await expect(page.locator('a[href*="?device="]')).toHaveCount(0);
  await page.unroute('**/auth/me');
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect(page.getByRole('button', { name: 'Device Fleet' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Web Apps' })).toBeVisible();
  await expect(page.getByText('Kitchen panel')).toHaveCount(0);
});

test('rechecks a scoped administrator without retaining identity on denial, failure or revocation', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped' });
  await page.goto('/');
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible();
  for (const status of [403, 503, 401]) {
    await page.route('**/auth/me', route => route.fulfill({ status, json: {} }), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    if (status === 401) {
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    } else {
      await expect(page.getByText(status === 403 ? /Access denied/ : /Couldn’t check your session/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
      await expect(page.getByText('Station reachable')).toHaveCount(0);
    }
    await expectPublicDirectory(page);
  }
});

for (const sessionMode of ['legacy', 'scoped']) {
  test(sessionMode + ' direct Admin navigation still checks access', async ({ page, context }) => {
    await installStationFixtures(context, { sessionMode, browserAccess: { signedIn: true, apps: [] } });
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
  });
}

test('hides legacy admin details while rechecking a restored page', async ({ page, context }) => {
  await installStationFixtures(context);
  const reads = [];
  page.on('request', request => {
    if (request.url().endsWith('/auth/context')) reads.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible();
  expect(reads).toHaveLength(1);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/auth/context', async route => {
    await pending;
    await route.fulfill({ json: { needsSetup: false, browserAccess: { signedIn: false } } });
  });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.getByText('Checking station…')).toBeVisible();
  await expectPublicDirectory(page);
  release();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(reads).toHaveLength(2);
});

test('keeps the scoped guest form intact during a tab recheck', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped', browserAccess: null, user: null });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Username').fill('member');
  const check = page.waitForResponse('**/auth/me');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await check;
  await expect(page.getByLabel('Username')).toHaveValue('member');
  await expect(page.getByText('Maple House')).toHaveCount(0);
});

async function stationHome(page, gesture) {
  const brand = page.getByRole('button', { name: 'Dayside Station' });
  if (gesture === 'double click') return brand.dblclick();
  await brand.click();
  await page.getByRole('dialog', { name: 'Dayside Station' }).getByRole('link', { name: 'Station', exact: true }).click();
}

for (const gesture of ['double click', 'switcher link']) {
  test(gesture + ' returns from idle sign-in to the Station directory', async ({ page, context }) => {
    await installStationFixtures(context, { sessionMode: 'scoped', browserAccess: null, user: null });
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Username').fill('member');
    await stationHome(page, gesture);
    await expect(page.getByLabel('Username')).toHaveCount(0);
    await expectPublicDirectory(page);
  });
}

test('prevents cancellation until the sign-in request settles', async ({ page, context }) => {
  await installStationFixtures(context, { browserAccess: { signedIn: false } });
  await page.goto('/');
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
  await signIn.click();
  await page.getByLabel('Username').fill('member');
  await page.getByLabel('Password', { exact: true }).fill('synthetic');
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/auth/token', async route => {
    await pending;
    await route.fulfill({ status: 401, json: {} });
  });
  const request = page.waitForRequest('**/auth/token');
  await signIn.click();
  await request;
  const cancel = page.getByRole('button', { name: 'Cancel' });
  for (const gesture of ['double click', 'switcher link']) {
    await stationHome(page, gesture);
    await expect(cancel).toBeDisabled();
  }
  release();
  await expect(cancel).toBeEnabled();
  await cancel.click();
  await expectPublicDirectory(page);
});

test('keeps the switcher clickable across wide headers until the mouse leaves', async ({ page, context }) => {
  await installStationFixtures(context);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const brand = app => page.getByRole('button', { name: 'Dayside ' + app });
  const menu = page.getByRole('dialog', { name: 'Dayside Station' });
  const link = app => menu.getByRole('link', { name: app, exact: true });
  const position = app => brand(app).evaluate(button => {
    const { x, y } = button.getBoundingClientRect();
    return [Math.round(x), Math.round(y)];
  });
  await page.goto('/');
  const station = await position('Station');
  await brand('Station').press('Enter');
  await link('Feed').press('Enter');
  await expect(page.locator('.feed-app[data-width="fluid"]')).toBeVisible();
  const feed = await position('Feed');
  expect(Math.abs(feed[0] - station[0])).toBeGreaterThan(100);

  await brand('Feed').click();
  await link('Station').click();
  expect(await position('Station')).toEqual(feed);
  // Travel back through the closed menu and gap, then click at the old coordinates.
  await page.mouse.move(feed[0] + 20, feed[1] + 20, { steps: 15 });
  await page.mouse.down();
  await page.mouse.up();
  await link('Feed').click({ timeout: 3000 });
  await expect(page.locator('.feed-app[data-width="fluid"]')).toBeVisible();
  expect(await position('Feed')).toEqual(feed);

  await brand('Feed').click();
  const dropdown = await menu.boundingBox();
  await link('Station').click();
  expect(await position('Station')).toEqual(feed);
  // Beside the button, inside the former menu's horizontal span.
  const beside = dropdown.x + dropdown.width - 12;
  const held = await brand('Station').boundingBox();
  expect(beside).toBeGreaterThan(held.x + held.width);
  await page.mouse.move(beside, dropdown.y + 12);
  await page.mouse.move(held.x + 20, (held.y + held.height + dropdown.y) / 2);
  expect(await position('Station')).toEqual(feed);
  await page.mouse.move(beside, held.y + held.height / 2);
  expect(await brand('Station').evaluate(button => button.getAnimations().some(animation =>
    animation.effect.getTiming().duration === 180))).toBe(true);
  await expect.poll(() => position('Station')).toEqual(station);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await brand('Station').click();
  await link('Feed').click();
  await expect(page.locator('.feed-app[data-width="fluid"]')).toBeVisible();
  expect(await position('Feed')).toEqual(station);
  const button = await brand('Feed').boundingBox();
  const modes = await page.locator('.feed-tabs__modes').boundingBox();
  expect(button.x + button.width).toBeLessThanOrEqual(modes.x);
  await page.mouse.move(1800, 800);
  expect(await position('Feed')).toEqual(feed);
});

for (const width of [1920, 390]) {
  test.describe('Showtime switcher at ' + width, () => {
    const touch = width === 390;
    test.use({ viewport: { width, height: 844 }, hasTouch: touch });
    test('switches both ways without overflowing the viewport', async ({ page, context }) => {
      await installStationFixtures(context);
      const brand = app => page.getByRole('button', { name: 'Dayside ' + app });
      const select = target => touch ? target.tap() : target.click();
      const position = app => brand(app).evaluate(el => {
        const { x, y } = el.getBoundingClientRect();
        return [x, y];
      });
      const switchTo = async (from, to) => {
        await select(brand(from));
        const dialog = page.getByRole('dialog', { name: 'Dayside Station' });
        await expect(dialog).toBeInViewport({ ratio: 1 });
        await select(dialog.getByRole('link', { name: to, exact: true }));
        await expect(brand(to)).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      };
      await page.goto('/showtime');
      const showtime = await position('Showtime');
      const natural = await brand('Showtime').boundingBox();
      await page.goto('/');
      const station = await position('Station');
      await switchTo('Station', 'Showtime');
      expect(await position('Showtime')).toEqual(touch ? showtime : station);
      const held = await brand('Showtime').boundingBox();
      expect(held.height).toEqual(natural.height);
      for (const name of ['Live', 'Shows', 'Games']) {
        const tab = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name });
        await expect(tab).toBeInViewport({ ratio: 1 });
        const bounds = await tab.boundingBox();
        expect(bounds.x >= held.x + held.width || bounds.y >= held.y + held.height).toBe(true);
      }
      if (!touch) {
        expect(await brand('Showtime').evaluate(button => {
          document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
          return button.getAnimations().length;
        })).toBe(1);
      }
      await expect.poll(() => position('Showtime')).toEqual(showtime);
      await switchTo('Showtime', 'Station');
      expect(await position('Station')).toEqual(touch ? station : showtime);
      if (!touch) await page.mouse.move(1800, 700);
      await expect.poll(() => position('Station')).toEqual(station);
    });
  });
}

for (const [app, chunk] of [['Showtime', 'ShowrunnerApp'], ['Feed', 'kiosk']]) {
  test('keeps the same visible wordmark while loading ' + app, async ({ page, context }) => {
    await installStationFixtures(context);
    await page.goto('/');
    const trigger = name => page.getByRole('button', { name: 'Dayside ' + name });
    const logo = await trigger('Station').locator('img').elementHandle();
    const label = await trigger('Station').locator('strong').elementHandle();
    const origin = await logo.boundingBox();
    const checkLogo = async () => {
      await expect(page.locator('.ds-wordmark img:visible')).toHaveCount(1);
      expect(await label.evaluate(node => node.isConnected && node.checkVisibility())).toBe(true);
      expect(await logo.evaluate(img => img.isConnected && img.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        && img === document.querySelector('.ds-wordmark img') && img.naturalWidth > 0)).toBe(true);
    };
    await trigger('Station').click();
    const menu = page.getByRole('dialog', { name: 'Dayside Station' });
    const asset = '**/assets/' + chunk + '-*.js';
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(asset, async route => { await pending; await route.continue(); });
    const requested = page.waitForRequest(asset);
    const firstFrame = await label.evaluateHandle(node => {
      const text = new Promise(resolve => document.addEventListener('click', () => {
        requestAnimationFrame(() => resolve(node.textContent));
      }, { once: true, capture: true }));
      return { text };
    });
    await menu.getByRole('link', { name: app, exact: true }).click();
    try {
      expect(await firstFrame.evaluate(frame => frame.text)).toBe(app);
      await requested;
      await expect(page.getByRole('status', { name: 'Starting' })).toBeVisible();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await checkLogo();
      expect(await logo.boundingBox()).toEqual(origin);
      expect(await label.textContent()).toBe(app);
      await expect(menu).toBeHidden();
      await expect(trigger('Station')).toBeHidden();
      await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeHidden();
    } finally {
      release();
    }
    await expect(trigger(app)).toBeVisible();
    await checkLogo();
    await trigger(app).click();
    await menu.getByRole('link', { name: 'Station', exact: true }).click();
    await expect(trigger('Station')).toBeVisible();
    await checkLogo();
    await page.getByRole('link', { name: 'Open a screen in this browser' }).click();
    await expect(page.getByText('This browser is a screen')).toBeVisible();
    await expect(page.locator('.ds-wordmark:visible')).toHaveCount(0);
  });
}

test('retires the loading wordmark when a scoped app denies access', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped' });
  await page.goto('/');
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible();
  const station = page.getByRole('button', { name: 'Dayside Station' });
  const logo = await station.locator('img').elementHandle();
  await station.click();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/auth/me', async route => {
    await pending;
    await route.fulfill({ status: 403, json: {} });
  });
  await page.getByRole('dialog', { name: 'Dayside Station' }).getByRole('link', { name: 'Admin' }).click();
  try {
    await expect(page.getByLabel('Loading session')).toBeVisible();
    expect(await logo.isVisible()).toBe(true);
    await expect(page.locator('.ds-wordmark:visible')).toHaveText('Dayside Admin');
    await expect(station).toBeHidden();
    await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeHidden();
  } finally {
    release();
  }
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
  await expect(page.locator('.ds-wordmark:visible')).toHaveCount(0);
});

async function blockPreferenceWrites(context) {
  await context.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, v) {
      if (k.startsWith('dayside.launcher.v1:')) throw new Error('Storage blocked');
      return write.call(this, k, v);
    };
  });
}

test('temporary preferences survive scoped rechecks only for their owner', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped' });
  await blockPreferenceWrites(context);
  await page.goto('/');
  const admin = page.getByRole('button', { name: 'Device Fleet' });
  await expect(admin).toBeVisible();
  const opener = page.getByRole('button', { name: 'Launcher settings' });
  await opener.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Study' }).click();
  await page.keyboard.press('Escape');
  const study = page.getByRole('link', { name: 'Study', exact: true });
  await expect(study).toHaveAccessibleDescription(/Starred/);

  async function recheck(accountId) {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/auth/me', async route => {
      await pending;
      await route.fulfill({ json: {
        householdId: 'fixture', accountId, personId: 'sample', sessionId: 'renewed', apps: [],
      } });
    }, { times: 1 });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText('Checking station…')).toBeVisible();
    await expect(study).not.toHaveAccessibleDescription(/Starred/);
    await expect(admin).toHaveCount(0);
    release();
    await expect(page.getByText('Station reachable')).toBeVisible();
  }
  await recheck('local');
  await expect(study).toHaveAccessibleDescription(/Starred/);
  await opener.click();
  await expect(dialog.getByRole('status')).toHaveText('Changes last until you leave this page.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Station Apps' }).click();
  await recheck('other');
  await expect(study).toBeVisible();
  await expect(study).not.toHaveAccessibleDescription(/Starred/);
  await recheck('local');
  await expect(study).toHaveAccessibleDescription(/Starred/);
});

test('temporary preferences remain reversible', async ({ page, context }) => {
  await installStationFixtures(context);
  await blockPreferenceWrites(context);
  await page.goto('/');
  await expect(page.getByText('Station reachable')).toBeVisible();
  const opener = page.getByRole('button', { name: 'Launcher settings' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Launcher settings' });
  const star = dialog.getByRole('button', { name: 'Study' });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('status')).toHaveText('Changes last until you leave this page.');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('desktop launcher tabs and settings are easy to target', async ({ page, context }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await installStationFixtures(context);
  await page.goto('/');
  let right;
  for (const name of ['Web Apps', 'Station Apps', 'Device Fleet']) {
    const tab = page.getByRole('button', { name, exact: true });
    await expect(tab).toBeVisible();
    const bounds = await tab.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    if (right) expect(bounds.x - right).toBeGreaterThanOrEqual(8);
    right = bounds.x + bounds.width;
  }
  const opener = page.getByRole('button', { name: 'Launcher settings' });
  await expect(opener.getByText('Launcher settings', { exact: true })).toBeVisible();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Launcher settings' });
  await expect(dialog.getByRole('group', { name: 'Star apps to show them first.' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(opener).toBeFocused();
});

test('launcher settings controls fit a narrow phone', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await installStationFixtures(context);
  await page.goto('/');
  await expect(page.getByText('Station reachable')).toBeVisible();
  const opener = page.getByRole('button', { name: 'Launcher settings' });
  await expect(opener).toHaveCSS('width', '44px');
  await expect(opener).toHaveCSS('height', '44px');
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Launcher settings' });
  const close = dialog.getByRole('button', { name: 'Close' });
  const choices = dialog.getByRole('group', { name: 'Open first' }).locator('label');
  for (const target of [close, choices.filter({ hasText: 'Web Apps' }), choices.filter({ hasText: 'Station Apps' })]) {
    const bounds = await target.boundingBox();
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  }
});

test('visible favorite respects access', async ({page, context}) => {
  await installStationFixtures(context, { featuresOff: [{ pages: ['/feed'] }] });
  await page.goto('/');
  await expect(page.getByText('Station reachable')).toBeVisible();
  await page.getByRole('button', { name: 'Launcher settings' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Feed' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Study' }).click();
  await dialog.getByText('Show tile descriptions').click();
  await page.keyboard.press('Escape');
  const grid = page.getByRole('region', { name: 'Web Apps' });
  const first = grid.locator('a.station-launch').first();
  await expect(first).toHaveAccessibleName('Study');
  await expect(first).toHaveAccessibleDescription('Starred');
  await expect(grid.locator('a[href="/feed"]')).toHaveCount(0);
  await grid.getByRole('link', { name: 'Study' }).click();
  await expect(page).toHaveURL(/\/study$/);
});

test('local station returns to its tab and reload uses the configured start', async ({ page, context }) => {
  await installStationFixtures(context, { featuresOff: [{ pages: ['/piano'] }], sessionMode: 'scoped' });
  const reads = [];
  page.on('request', request => {
    if (/\/auth\/(context|me)$/.test(request.url())) reads.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Device Fleet' })).toBeVisible();
  const initialReads = reads.length;
  const length = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Station Apps' }).click();
  await expect(page.getByText('Opens on this device')).toBeVisible();
  await expect(page.locator('main a[href="/piano"],main a[href^="/app/"]')).toHaveCount(0);
  expect(reads).toHaveLength(initialReads);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.getByRole('link', { name: 'Screen', exact: true }).click();
  await expect(page.getByText('This browser is a screen')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Station Apps' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Web Apps' })).toBeVisible();
});

test('Back restores the initial Station tab after changing Open first', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped' });
  await page.goto('/');
  async function startWith(name) {
    await expect(page.getByText('Station reachable')).toBeVisible();
    await page.getByRole('button', { name: 'Launcher settings' }).click();
    const options = page.getByRole('group', { name: 'Open first' });
    await options.getByText(name, { exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(options).toBeHidden();
  }
  await startWith('Station Apps');
  await page.reload();
  const station = page.getByRole('heading', { name: 'Station Apps' });
  await expect(station).toBeVisible();
  await startWith('Web Apps');
  await page.getByRole('link', { name: 'Screen', exact: true }).click();
  await expect(page.getByText('This browser is a screen')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Station reachable')).toBeVisible();
  await expect(station).toBeVisible();
  await page.reload();
  await expect(page.getByText('Station reachable')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Web Apps' })).toBeVisible();
});

test('reload Screen then Back restores Station Apps', async ({ page, context }) => {
  await installStationFixtures(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'Station Apps' }).click();
  await page.getByRole('link', { name: 'Screen', exact: true }).click();
  await expect(page.getByText('This browser is a screen')).toBeVisible();
  await page.reload();
  await expect(page.getByText('This browser is a screen')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Station Apps' })).toBeVisible();
});

test('fleet filter survives details', async ({ page, context }) => {
  const devices = [
    { id: 'a', name: 'Den', type: 'shield-tv', connection: { state: 'connected' }, now: { title: 'Fitness' } },
    { id: 'b', name: 'Desk', type: 'linux-pc', connection: { state: 'not-heard', lastSeenAt: '2026-12-01T00:00:00Z' } },
    { id: 'c/d', name: 'Camera' },
    { id: 'e', name: 'Tablet', type: 'android-tablet', connection: { state: 'asleep' } },
    ...Array.from({ length: 24 }, (_, i) => ({ id: String(i), name: 'Speaker ' + i, type: 'speaker' })),
  ];
  await installStationFixtures(context, { devices });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  const rows = page.locator('a[href*="?device="]');
  await expect(rows).toHaveCount(28);
  await expect(page.getByRole('link', { name: /Den.*Connected.*Fitness/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Tablet.*Asleep/ })).toBeVisible();
  await page.getByRole('button', { name: 'Not answering' }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole('searchbox').fill('Desk');
  await expect(rows.locator('time')).toHaveAttribute('datetime', '2026-12-01T00:00:00Z');
  await page.getByRole('link', { name: /Desk/ }).click();
  await expect(page).toHaveURL(/devices\?device=b$/);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Not answering' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await page.getByRole('searchbox').fill('Camera');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows).toHaveCount(28);
  await page.getByRole('button', { name: 'No status reported' }).click();
  await page.getByRole('searchbox').fill(' CAMERA ');
  await expect(rows).toHaveAttribute('href', '/admin/household/devices?device=c%2Fd');
});

test('fleet refresh drops private data on denial and retries once on request', async ({ page, context }) => {
  await installStationFixtures(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByText('18 d 4 h')).toBeVisible();
  const inventory = page.getByRole('region', { name: 'Device Fleet' });
  await inventory.getByRole('searchbox').fill('Kitchen');
  await inventory.getByRole('button', { name: 'All', exact: true }).click();
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('Kitchen');
  await page.route('**/api/v1/fleet/devices', route => route.fulfill({ status: 403, json: {} }), { times: 1 });
  await inventory.getByRole('button', { name: 'Refresh devices' }).click();
  await expect(inventory.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Kitchen panel')).toHaveCount(0);
  await expect(page.getByText('18 d 4 h')).toHaveCount(0);
  await inventory.getByRole('button', { name: 'Retry' }).click();
  await expect(inventory.getByRole('searchbox')).toHaveValue('');
  await expect(page.getByText('Kitchen panel')).toBeVisible();
});
