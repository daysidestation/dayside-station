import { test, expect } from '@playwright/test';
import { installStationFixtures } from './fixtures.mjs';

test('starts without hardware', async ({page,context}) => {
  await installStationFixtures(context)
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Web Apps'})).toBeVisible()
  await expect(page.getByRole('heading',{name:'Screen Apps'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Open a screen in this browser'})).toHaveAttribute('href','/screen')
  await expect(page.getByRole('link',{name:'Set up a screen'})).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})
test('continues first admin password setup', async ({page,context}) => {
  await installStationFixtures(context,{needsSetup:true,setupAdmin:'sample',browserAccess:{signedIn:false}})
  await page.goto('/')
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByText(/Set up this station.s administrator/)).toBeVisible()
})

test('starts setup for a new household', async ({page, context}) => {
  await installStationFixtures(context, {needsSetup:true,newHousehold:true,setupAdmin:null})
  await page.goto('/')
  await expect(page).toHaveURL(/\/setup$/)
})

test('signed-out discovery respects disabled apps and avoids private reads', async ({page, context}) => {
  const privateRequests = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/v1\/(admin\/(household|integrations|setup)|screens|fleet\/server)$/.test(path)) privateRequests.push(path)
  })
  await installStationFixtures(context, { browserAccess: { signedIn: false }, featuresOff: [{ pages: ['/feed'] }] })
  await page.goto('/')
  await expect(page.getByRole('link',{name:'Sign in'})).toHaveAttribute('href','/admin')
  await expect(page.locator('a[href="/feed"]')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Server' })).toHaveCount(0)
  expect(privateRequests).toEqual([])
})

test('shares a single scoped session with the wordmark', async ({page, context}) => {
  const requests = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/auth/me') requests.push(request.url())
  })
  await installStationFixtures(context, { sessionMode: 'scoped' })
  await page.goto('/')
  await expect(page.getByText('Sam')).toBeVisible()
  expect(requests).toHaveLength(1)
})

test('offers a retry after a failed public check', async ({page, context}) => {
  await installStationFixtures(context)
  await page.route('**/auth/context', route => route.fulfill({status:503}), {times:1})
  await page.goto('/')
  await expect(page.getByText('Station reachable')).toHaveCount(0)
  await page.getByRole('button', {name:'Retry'}).click()
  await expect(page.getByText('Station reachable')).toBeVisible()
  await expect(page.getByText('Sam')).toBeVisible()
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
  await expect(page.getByText('Sam')).toBeVisible()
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
  await expect(page.getByText('Sam')).toHaveCount(0)
  await expect(page.getByText('Station reachable')).toHaveCount(0)
  release()
  await expect(page.getByText('Station reachable')).toBeVisible()
  await expect(page.locator('a[href="/admin"]')).toHaveCount(0)
  await expect(page.getByText('Your Household')).toHaveCount(0)
})

test('puts the screen trial in reach before the app list on phones', async ({page, context}) => {
  await installStationFixtures(context, { browserAccess: { signedIn: false } })
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/')
  const signIn = page.getByRole('link', { name: 'Sign in' })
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
      await expect(page.getByRole('heading', { name: 'Screen Apps' })).toBeVisible();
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
    if (request.url().includes('/api/v1/fleet/')) reads.push(new URL(request.url()).pathname);
  });
  await page.goto('/');
  await expect(page.getByText('18 d 4 h')).toBeVisible();
  await expect(page.getByText('192.0.2.10')).toBeHidden();
  await page.getByText('Technical details').press('Enter');
  await expect(page.getByText('192.0.2.10')).toBeVisible();
  await expect(page.getByText('315 MiB')).toBeVisible();
  expect(reads).toEqual(['/api/v1/fleet/server']);
  await page.getByRole('button', { name: 'Refresh server' }).click();
  await expect.poll(() => reads).toEqual(['/api/v1/fleet/server', '/api/v1/fleet/server']);
});
