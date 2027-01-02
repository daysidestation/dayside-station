import { test, expect } from '@playwright/test';
import { installDirectoryFixtures, installStationFixtures } from './fixtures.mjs';

test('starts without hardware', async ({page,context}) => {
  await installStationFixtures(context)
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Web Apps'})).toBeAttached()
  await expect(page.getByRole('button',{name:'Station Apps'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Open a screen in this browser'})).toHaveAttribute('href','/screen')
  await expect(page).toHaveURL(/\/$/)
})
test('separates station routes, persists launcher settings and opens devices only on demand', async ({ page, context }) => {
  await installStationFixtures(context);
  const fleet = [];
  page.on('request', request => {
    if (/\/api\/v1\/(fleet\/|screens$)/.test(request.url())) fleet.push(request.url());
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
  await expect(page.getByRole('region', { name: 'Station Apps' })).toBeVisible();
  await expect(page.locator('.station-launch').first()).toHaveAttribute('href', '/school');
  await expect(page.locator('.station-launch')).toHaveCount(4);
  await expect(page.getByRole('main').locator('a[href^="/app/"], a[href="/study"]')).toHaveCount(0);
  await expect(page.getByText('Start a school session.')).toHaveCount(0);
  expect(fleet).toEqual([]);
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByRole('link', { name: /Kitchen panel/ })).toHaveAttribute('href', '/admin/household/devices?device=panel');
  await expect(page.getByText('No saved screen layouts')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pair screens' })).toHaveAttribute('href', '/admin/household/screens');
});

test('layout and device may share an id', async ({ page, context }) => {
  const item = { id:'hall', name:'Hall' }
  await installStationFixtures(context, {
    devices:[{...item, type:'display', connection:{state:'connected'}}],
    screens:[{...item, resolution:{width:1080, height:1920}}]
  })
  await page.goto('/')
  await page.getByRole('button', { name:'Device Fleet' }).click()
  await expect(page.locator('a.station-device')).toHaveCount(1)
  await expect(page.locator('a.station-device')).toContainText('Connected')
  const panel = page.getByRole('region', { name:'Screen layouts' })
  await expect(panel).toContainText('Hall')
  await expect(panel).toContainText('1080 × 1920')
  await expect(panel.locator('a[href*="?device="]')).toHaveCount(0)
})

test('layout failure retries', async ({ page, context }) => {
  await installStationFixtures(context);
  await page.route('**/api/v1/screens', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByText('Screen layouts unavailable')).toBeVisible();
  await expect(page.getByText('No saved screen layouts')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Pair screens' })).toHaveCount(0);
  await page.getByRole('button', {name:'Retry screen layouts'}).click();
  await expect(page.getByText('No saved screen layouts')).toBeVisible();
});

test('excluded layouts make no request', async ({ page, context }) => {
  await installStationFixtures(context, { featuresOff:[{admin:['/admin/household/screens']}] });
  const screenRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/screens') screenRequests.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByText('Kitchen panel')).toBeVisible();
  expect(screenRequests).toHaveLength(0);
  await expect(page.getByRole('link', {name:'Pair screens'})).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Screen layouts' })).toHaveCount(0);
});

test('continues first admin password setup', async ({page,context}) => {
  await installStationFixtures(context,{needsSetup:true,setupAdmin:'sample',browserAccess:{signedIn:false}})
  await page.goto('/')
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByText(/Set up this station.s administrator/)).toBeVisible()
})

test('household actions reflect known counts', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installStationFixtures(context);
  await page.goto('/');
  await expect(page.getByRole('link', { name: '1 member' })).toHaveAttribute('href', '/admin/household/members');
  await expect(page.getByRole('complementary', { name: 'Household' })).toBeVisible();
  await expect(page.getByText('Maple House')).toHaveCount(1);
  await expect(page.getByText('App setup complete')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Pair screens' })).toHaveCount(0);
  await expect(page.getByText('Getting Started')).toHaveCount(0);
});

async function connectedHousehold(page) {
  await page.route('**/api/v1/admin/household', route => route.fulfill({ json: {
    members: [{ username: 'sam', display_name: 'Sam' }],
  } }));
  await page.route('**/api/v1/admin/integrations', route => route.fulfill({ json: {
    integrations: [{ provider: 'plex', hasAuth: true }],
  } }));
}

test('household disclosure follows keyboard order and reuses the reader across breakpoints', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installStationFixtures(context);
  const reads = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/v1\/admin\/(household|integrations|setup)$/.test(path)) reads.push(path);
  });
  await connectedHousehold(page);
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Maple House', exact: true });
  const panel = page.getByRole('complementary', { name: 'Household' });
  const first = page.locator('.station-launch').first();
  const trial = page.getByRole('link', { name: 'Open a screen in this browser' });
  const members = panel.getByRole('link', { name: '1 member' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await toggle.press('Enter');
  await expect(panel.getByRole('link', { name: 'Sam' })).toHaveAttribute('href', '/admin/household/members/sam');
  await expect(panel.getByRole('link', { name: 'Plex' })).toHaveAttribute('href', '/admin/system/integrations/plex');
  await page.keyboard.press('Tab');
  await expect(members).toBeFocused();

  await page.setViewportSize({ width: 1100, height: 844 });
  await expect(toggle).toHaveCount(0);
  await expect(members).toBeVisible();
  expect((await panel.boundingBox()).x).toBeGreaterThan((await first.boundingBox()).x);
  await trial.focus();
  await page.keyboard.press('Tab');
  await expect(members).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(members).toBeVisible();
  expect(reads.sort()).toEqual(['/api/v1/admin/household', '/api/v1/admin/integrations', '/api/v1/admin/setup']);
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
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await installStationFixtures(context)
  await page.route('**/auth/context', route => route.fulfill({status:503}), {times:1})
  await page.goto('/')
  await expect(page.getByText('Station reachable')).toHaveCount(0)
  await page.getByRole('button', {name:'Retry'}).click()
  await expect(page.getByText('Station reachable')).toBeAttached()
  await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeVisible()
})

test('keeps a single heading and comfortable mobile targets', async ({page, context}) => {
  await installStationFixtures(context)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByText('Station reachable')).toBeAttached()
  expect(await page.locator('a:visible, button:visible').evaluateAll(elements => elements
    .filter(el => el.getBoundingClientRect().height < 44 || el.getBoundingClientRect().right > innerWidth)
    .map(el => el.outerHTML.slice(0,120)))).toEqual([])
})

test('conceals stale household data throughout a recheck while portraits load', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installStationFixtures(context);
  await connectedHousehold(page);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const portrait = page.locator('img[src*="/users/sam"]');
  await page.route('**/api/v1/static/img/users/sam?*', async route => {
    await pending;
    await route.fulfill({ status: 404 });
  });
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const members = page.getByRole('link', { name: '1 member', exact: true });
    await expect(members).toBeVisible();
    await expect(page.getByRole('link', { name: 'Plex' })).toBeVisible();
    await expect(portrait).toBeAttached();
    await page.route('**/auth/context', async route => {
      await pending;
      await route.fulfill({ json: {
        needsSetup: false, browserAccess: { signedIn: false }, featuresOff: [{ pages: ['/admin'] }],
      } });
    });
    await page.evaluate(() => window.dispatchEvent(new Event('dayside:feature-off')));
    await expect(page.getByText('Checking station…')).toBeVisible();
    await expect(members).toHaveCount(0);
    await expect(page.getByText(/Sam|Plex/)).toHaveCount(0);
    await expect(portrait).toHaveCount(0);
    await expect(page.getByText('Station reachable')).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByText('Station reachable')).toBeAttached();
  await expect(page.locator('a[href="/admin"]')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Household' })).toHaveCount(0);
});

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
      await expect(page.getByRole('region', { name: 'Web Apps' })).toBeVisible();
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
  await expect(page.getByRole('region', { name: 'Web Apps' })).toBeVisible();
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
    await expect(signIn).toBeVisible();
    await expectPublicDirectory(page);
    await signIn.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Open a screen in this browser' })).toBeFocused();
  });
}

test('rechecks a scoped account changed in another tab before showing private data', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await expect(page.getByRole('region', { name: 'Web Apps' })).toBeVisible();
  await expect(page.getByText('Kitchen panel')).toHaveCount(0);
});

test('rechecks a scoped administrator without retaining identity on denial, failure or revocation', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await page.setViewportSize({ width: 1440, height: 900 });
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
    const asset = '**/assets/' + chunk + '-*.js';
    const intercepted = Promise.withResolvers();
    const pending = Promise.withResolvers();
    await context.route(asset, async route => {
      intercepted.resolve();
      await pending.promise;
      await route.continue();
    });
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
    const firstFrame = await label.evaluateHandle(node => {
      const text = new Promise(resolve => document.addEventListener('click', () => {
        requestAnimationFrame(() => resolve(node.textContent));
      }, { once: true, capture: true }));
      return { text };
    });
    await menu.getByRole('link', { name: app, exact: true }).click();
    try {
      expect(await firstFrame.evaluate(frame => frame.text)).toBe(app);
      await intercepted.promise;
      await expect(page.getByRole('status', { name: 'Starting' })).toBeVisible();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await checkLogo();
      expect(await logo.boundingBox()).toEqual(origin);
      expect(await label.textContent()).toBe(app);
      await expect(menu).toBeHidden();
      await expect(trigger('Station')).toBeHidden();
      await expect(page.getByRole('link', { name: '1 member', exact: true })).toBeHidden();
    } finally {
      pending.resolve();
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
  await page.setViewportSize({ width: 1440, height: 900 });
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
    await expect(page.getByText('Station reachable')).toBeAttached();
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
  await expect(page.getByText('Station reachable')).toBeAttached();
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

test('active tab without eyebrow', async ({ page, context }) => {
  await installStationFixtures(context);
  await page.goto('/');
  const tab = page.getByRole('button', { name: 'Web Apps', exact: true });
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await expect(tab).toHaveCSS('box-shadow', 'none');
  await expect(tab).toHaveCSS('font-weight', '600');
  const directory = page.getByRole('region', { name: 'Web Apps' });
  await expect(directory).toBeVisible();
  await expect(directory.getByRole('heading', { name: 'Web Apps' })).toHaveCSS('position', 'absolute');
  const healthy = directory.getByText('Station reachable');
  await expect(healthy).toBeAttached();
  await expect(healthy).toHaveCSS('position', 'absolute');
  await expect(page.locator('.station-status')).toHaveCount(0);
  await expect(directory.getByRole('heading', { name: /Starred|All apps/ })).toHaveCount(0);
});

function expectPhoneDensity(bounds, top, bottom, description) {
  const visible = bounds.filter(rect => rect.top >= top && rect.bottom <= bottom).length;
  test.info().annotations.push({ type: '390×844', description: `${description}: ${visible} complete app links` });
  expect(visible).toBeGreaterThanOrEqual(8);
}

test('names-only directory fits at least eight apps above the phone tabs', async ({ page, context }) => {
  await installDirectoryFixtures(context);
  await context.addInitScript(() => localStorage.setItem('ds-color-scheme', 'auto'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const main = page.getByRole('main');
  const cards = main.locator('a.station-launch:visible');
  const descriptions = cards.locator('[id^="task-"]');
  await expect(descriptions.first()).toBeVisible();
  await page.getByRole('button', { name: 'Launcher settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Launcher settings' });
  await dialog.getByText('Show tile descriptions').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(descriptions).toHaveCount(0);
  await expect(cards).toHaveCount(12);
  const nav = page.getByRole('button', { name: 'Web Apps', exact: true });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
    await page.evaluate(() => document.fonts.ready);
    const bounds = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    expect(bounds.filter(rect => rect.width < 44 || rect.height < 44)).toEqual([]);
    const top = await main.evaluate(el => el.getBoundingClientRect().top);
    const bottom = await nav.evaluate(el => el.parentElement.getBoundingClientRect().top);
    expectPhoneDensity(bounds, top, bottom, `${colorScheme} names only`);
  }
});

test('directory clears bottom tabs', async ({ page, context }) => {
  await installDirectoryFixtures(context);
  await context.addInitScript(() => localStorage.setItem('ds-color-scheme', 'auto'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Study', exact: true })).toBeVisible();
  const household = page.getByRole('button', { name: 'Maple House', exact: true });
  await expect(household).toHaveAttribute('aria-expanded', 'false');
  const main = page.getByRole('main');
  const cards = main.locator('a.station-launch:visible');
  const nav = page.getByRole('button', { name: 'Web Apps', exact: true });

  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
    for (const width of [390, 320, 360, 768, 1024, 1100, 1440, 1920]) {
      await test.step(`${colorScheme} at ${width}×844`, async () => {
        await page.setViewportSize({ width, height: 844 });
        if (width < 1100) await expect(household).toBeVisible();
        else await expect(page.getByRole('link', { name: '6 members' })).toBeVisible();
        await expect(cards).toHaveCount(12);
        await main.evaluate(async node => {
          node.scrollTop = 0;
          await document.fonts.ready;
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await main.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        const bounds = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        expect(bounds.filter(rect => rect.width < 44 || rect.height < 44)).toEqual([]);
        const bottom = width < 768
          ? await nav.evaluate(el => el.parentElement.getBoundingClientRect().top)
          : await main.evaluate(el => el.getBoundingClientRect().bottom);
        if (width === 390) {
          const top = await main.evaluate(el => el.getBoundingClientRect().top);
          expectPhoneDensity(bounds, top, bottom, `${colorScheme} with descriptions`);
        }
        await cards.last().scrollIntoViewIfNeeded();
        await expect(cards.last()).toBeInViewport({ ratio: 1 });
        expect(await cards.last().evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(bottom);
      });
    }
  }
  const panel = page.getByRole('complementary', { name: 'Household' });
  await expect(panel.getByRole('list', { name: 'Integrations' }).getByRole('link')).toHaveCount(9);
  const portraits = panel.getByRole('list', { name: 'Members' }).locator('img.piano-avatar');
  await expect.poll(() => portraits.evaluateAll(images =>
    images.filter(image => image.complete && image.naturalWidth > 0).length)).toBe(5);
  // The fixture returns 404 for both Casey and the household fallback picture.
  const fallback = panel.getByRole('link', { name: 'Casey' }).locator('span.piano-avatar');
  await expect(fallback).toBeVisible();
  await expect(fallback).toBeEmpty();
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
  await expect(page.getByText('Station reachable')).toBeAttached();
  const opener = page.getByRole('button', { name: 'Launcher settings' });
  await expect(opener).toHaveCSS('width', '44px');
  await expect(opener).toHaveCSS('height', '44px');
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Launcher settings' });
  await dialog.locator('.ds-sheet__panel').evaluate(panel =>
    Promise.all(panel.getAnimations().map(animation => animation.finished)));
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
  await installStationFixtures(context, { browserAccess: { signedIn: false }, featuresOff: [{ pages: ['/feed'] }] });
  await context.addInitScript(() => {
    localStorage.setItem('dayside.launcher.v1:guest', JSON.stringify({ favorites: ['/feed'] }));
  });
  await page.goto('/');
  await expect(page.getByText('Station reachable')).toBeAttached();
  const grid = page.getByRole('region', { name: 'Web Apps' });
  await expect(grid.getByRole('heading', { name: /Starred|All apps/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Launcher settings' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Feed' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Study' }).click();
  await dialog.getByText('Show tile descriptions').click();
  await page.keyboard.press('Escape');
  const first = grid.locator('a.station-launch').first();
  await expect(first).toHaveAccessibleName('Study');
  await expect(first).toHaveAccessibleDescription('Starred');
  await expect(grid.getByRole('heading', { name: 'Starred' })).toBeVisible();
  await expect(grid.getByRole('heading', { name: 'All apps' })).toBeVisible();
  await expect(grid.locator('a[href="/study"]')).toHaveCount(1);
  await expect(grid.locator('a[href="/feed"]')).toHaveCount(0);
  await grid.getByRole('link', { name: 'Study' }).click();
  await expect(page).toHaveURL(/\/study$/);
});

test('visible favorites keep saved order and omit the empty app group', async ({ page, context }) => {
  await installStationFixtures(context, { browserAccess: { signedIn: false } });
  await context.addInitScript(() => {
    localStorage.setItem('dayside.launcher.v1:guest', JSON.stringify({
      start: 'station', favorites: ['/school', '/screen', '/fitness', '/piano'],
    }));
  });
  await page.goto('/');
  const directory = page.getByRole('region', { name: 'Station Apps' });
  await expect(directory.getByRole('heading', { name: 'Starred' })).toBeVisible();
  await expect(directory.getByRole('heading', { name: 'All apps' })).toHaveCount(0);
  await expect(directory.getByRole('link').locator('strong')).toHaveText(['School', 'Screen', 'Fitness', 'Piano']);
  await expect(directory.getByRole('link', { name: 'School' })).toHaveAccessibleDescription('Starred Start a school session.');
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
  await expect(page.getByRole('region', { name: 'Station Apps' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Web Apps' })).toBeVisible();
});

test('Back restores the initial Station tab after changing Open first', async ({ page, context }) => {
  await installStationFixtures(context, { sessionMode: 'scoped' });
  await page.goto('/');
  async function startWith(name) {
    await expect(page.getByText('Station reachable')).toBeAttached();
    await page.getByRole('button', { name: 'Launcher settings' }).click();
    const options = page.getByRole('group', { name: 'Open first' });
    await options.getByText(name, { exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(options).toBeHidden();
  }
  await startWith('Station Apps');
  await page.reload();
  const station = page.getByRole('region', { name: 'Station Apps' });
  await expect(station).toBeVisible();
  await startWith('Web Apps');
  await page.getByRole('link', { name: 'Screen', exact: true }).click();
  await expect(page.getByText('This browser is a screen')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Station reachable')).toBeAttached();
  await expect(station).toBeVisible();
  await page.reload();
  await expect(page.getByText('Station reachable')).toBeAttached();
  await expect(page.getByRole('region', { name: 'Web Apps' })).toBeVisible();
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
  await expect(page.getByRole('region', { name: 'Station Apps' })).toBeVisible();
});

test('fleet filter survives details', async ({ page, context }) => {
  await installDirectoryFixtures(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  const rows = page.locator('a[href*="?device="]');
  await expect(rows).toHaveCount(28);
  await expect(page.getByRole('region', { name: 'Screen layouts' }).getByRole('listitem')).toHaveCount(8);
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
  await expect(page.getByRole('region', { name: 'Screen layouts' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Pair screens' })).toHaveCount(0);
  await inventory.getByRole('button', { name: 'Retry' }).click();
  await expect(inventory.getByRole('searchbox')).toHaveValue('');
  await expect(page.getByText('Kitchen panel')).toBeVisible();
});

for (const status of [401, 403]) {
  test('denied layouts hide pairing on ' + status, async ({ page, context }) => {
    await installStationFixtures(context);
    await page.route('**/api/v1/screens', route => route.fulfill({ status, json: {} }));
    await page.goto('/');
    const failedRead = page.waitForResponse('**/api/v1/screens');
    await page.getByRole('button', { name: 'Device Fleet' }).click();
    await failedRead;
    await expect(page.getByRole('region', { name: 'Screen layouts' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Pair screens' })).toHaveCount(0);
    await expect(page.getByText('No saved screen layouts')).toHaveCount(0);
  });
}

test('stacked layouts jump focuses the panel without changing history', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installStationFixtures(context, {
    devices: Array.from({ length: 20 }, (_, index) => ({
      id: String(index), type: 'display', name: 'Office ' + index, screens: [{ name: 'Side panel' }],
    })),
    screens: [
      { id: 'entry', name: 'Entry', resolution: null },
      { id: 'unknown', name: 'Unknown', resolution: {} },
    ],
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await page.getByRole('searchbox').fill('side');
  await expect(page.locator('a.station-device')).toHaveCount(20);
  await expect(page.locator('a.station-device').first()).toContainText('Side panel');
  const length = await page.evaluate(() => history.length);
  const jump = page.getByRole('button', { name: 'Screen layouts' });
  await jump.click();
  const panel = page.getByRole('region', { name: 'Screen layouts' });
  await expect(panel.getByRole('heading')).toBeFocused();
  await expect(panel.getByRole('heading')).toBeInViewport();
  await expect(panel).toContainText('Entry');
  await expect(panel).not.toContainText('×');
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(jump).toBeHidden();
  const first = await page.locator('a.station-device').first().boundingBox();
  expect((await panel.boundingBox()).x).toBeGreaterThan(first.x + first.width);
});

test('Web Apps starts at the top after jumping to layouts on a narrow phone', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await installDirectoryFixtures(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.locator('a.station-device')).toHaveCount(28);
  await page.getByRole('button', { name: 'Screen layouts' }).click();
  const heading = page.getByRole('region', { name: 'Screen layouts' }).getByRole('heading');
  await expect(heading).toBeInViewport();
  const main = page.getByRole('main');
  expect(await main.evaluate(node => node.scrollTop)).toBeGreaterThan(740);
  await page.getByRole('button', { name: 'Web Apps', exact: true }).click();
  await expect(main.locator('a.station-launch')).toHaveCount(12);
  await expect(main).toHaveJSProperty('scrollTop', 0);
  await expect(main.locator('a.station-launch').first()).toBeInViewport({ ratio: 1 });
});

test('layouts precede server even with no devices', async ({ page, context }) => {
  await installStationFixtures(context, { devices: [] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  await expect(page.getByText('No devices registered.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pair screens' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Screen layouts|Server/ })).toHaveText([/Screen layouts/, 'Server']);
});

test('fleet retry keeps layouts and server disabled until access is confirmed', async ({ page, context }) => {
  await installStationFixtures(context, { devices: [] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Device Fleet' }).click();
  const layouts = page.getByRole('region', { name: 'Screen layouts' });
  const server = page.getByRole('heading', { name: 'Server' });
  await expect(layouts.getByRole('link', { name: 'Pair screens' })).toBeVisible();
  await expect(page.getByText('18 d 4 h')).toBeVisible();

  const reads = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/screens' || path === '/api/v1/fleet/server') reads.push(path);
  });
  const devicesPath = '**/api/v1/fleet/devices';
  const deny = route => route.fulfill({ status: 403, json: {} });
  await page.route(devicesPath, deny, { times: 1 });
  await page.getByRole('button', { name: 'Refresh devices' }).click();
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();

  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route(devicesPath, async route => {
    await pending;
    await deny(route);
  }, { times: 1 });
  try {
    const retryStarted = page.waitForRequest(devicesPath);
    await retry.click();
    await retryStarted;
    await expect(page.getByText('Loading devices…')).toBeVisible();
    expect(await layouts.count()).toBe(0);
    expect(await server.count()).toBe(0);
    expect(reads).toEqual([]);
  } finally {
    release();
  }
  await expect(retry).toBeVisible();
  expect(reads).toEqual([]);
  await retry.click();
  await expect(layouts.getByRole('link', { name: 'Pair screens' })).toBeVisible();
  await expect(page.getByText('18 d 4 h')).toBeVisible();
  expect(reads.sort()).toEqual(['/api/v1/fleet/server', '/api/v1/screens']);
});
