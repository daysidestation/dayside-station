import { expect, test } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const next = page => page.evaluate(() => {
  history.pushState({ key: 'second', idx: 1 }, '', '/invite/second');
  dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
});
const recheck = page => page.evaluate(() => dispatchEvent(new Event('dayside:feature-off')));
const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
const anchors = ['.auth-card', '.auth-brand', '.auth-card section'];
const phone = page => page.addInitScript(() => {
  window.dayside = { deviceId: 'phone', confirmOwner: () => true };
});
async function held(page, probe, selectors = anchors) {
  const slot = page.locator('.auth-card .ds-slot--loading');
  await expect(slot).toBeVisible();
  await expect(slot.locator('[aria-hidden=true] :is(button,input,a[href],[tabindex="0"])')).toHaveCount(0);
  await probe.settle();
  return probe.places(selectors);
}

for (const width of [360, 1440]) {
  test(`invitation isolates a late submission and reserves retry at ${width}`, async ({ page }) => {
    const first = Promise.withResolvers(), accept = Promise.withResolvers(), sent = Promise.withResolvers();
    const second = Promise.withResolvers();
    let attempts = 0;
    const probe = await openHeld(page, { name: 'invite', width, url: '/invite/first', answer: async url => {
      if (url.pathname.endsWith('/invite/first')) return first.promise;
      if (url.pathname.endsWith('/first/accept')) { sent.resolve(); return accept.promise; }
      if (url.pathname.endsWith('/invite/second')) return ++attempts === 1 ? second.promise : { username: 'Second', requiresCode: false };
    } });
    const selectors = [...anchors, '.auth-horizon'];
    const before = await held(page, probe, selectors);
    first.resolve({ username: 'First', requiresCode: true });
    await page.getByLabel(/Recipient code/).fill('fixture');
    for (const label of ['Password', 'Confirm password']) await page.getByLabel(label, { exact: true }).fill('sample-password');
    probe.expectStill(before, await probe.places(selectors));
    await button(page, 'Create account').click();
    await sent.promise;
    await next(page);
    await expect(page.getByText('Welcome, First')).toHaveCount(0);
    await expect(page.locator('.auth-card form')).toHaveCount(0);
    probe.expectStill(before, await held(page, probe, selectors));
    second.resolve({ status: 503 });
    await expect(page.getByRole('alert')).toBeVisible();
    probe.expectStill(before, await probe.places(selectors));
    await button(page, 'Retry').press('Enter');
    await expect(page.getByText('Welcome, Second')).toBeVisible();
    accept.resolve({ token: 'fixture' });
    await probe.settle();
    await expect(page.getByLabel('Current password')).toHaveValue('');
    await expect(button(page, 'Create account')).toBeDisabled();
    probe.expectStill(before, await probe.places(selectors));
    await probe.expectNoShift();
  });

  test(`device challenge leaves Cancel and Unlock in place after 409 at ${width}`, async ({ page }) => {
    await phone(page);
    const challenge = Promise.withResolvers();
    let attempts = 0;
    const probe = await openHeld(page, { name: 'unlock', width, url: '/admin/content/art', answer: url => {
      if (url.pathname.endsWith('/auth/context')) return { needsSetup: false, sessionMode: 'scoped', householdId: 'home', factorsEnabled: true };
      if (url.pathname.endsWith('/auth/me')) return { householdId: 'home', accountId: 'a', personId: 'p', sessionId: 's', apps: [], stepUpApps: ['admin'] };
      if (url.pathname.endsWith('/device-unlock')) return ++attempts === 1 ? challenge.promise : { subject: 'fixture' };
    } });
    const selectors = [...anchors, '.auth-title', '.auth-lead', '.auth-card section > div > button:first-of-type', '.auth-card section > div > button:last-child'];
    const before = await held(page, probe, selectors);
    challenge.resolve({ status: 409 });
    await expect(button(page, 'Use a code instead')).toBeVisible();
    probe.expectStill(before, await probe.places(selectors));
    await button(page, 'Unlock').click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await probe.settle();
    probe.expectStill(before, await probe.places(selectors));
    await expect(button(page, 'Cancel')).toBeEnabled();
    await probe.expectNoShift();
  });

  test(`Notes sign-in dialog holds its position and draft at ${width}`, async ({ page }) => {
    await phone(page);
    let pending;
    const probe = await openHeld(page, { name: 'sign-in', width, url: '/notes', answer: url => {
      if (url.pathname.endsWith('/auth/context')) {
        if (url.searchParams.has('device')) return { deviceOwned: false };
        return pending?.promise ?? { needsSetup: false, browserAccess: { signedIn: false } };
      }
      if (url.pathname.includes('/notes')) return { status: 401 };
    } });
    await expect(button(page, 'Sign in')).toBeVisible();
    pending = Promise.withResolvers();
    await recheck(page);
    await button(page, 'Sign in').click();
    const before = await held(page, probe);
    pending.resolve({ status: 503 });
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toBeVisible();
    probe.expectStill(before, await probe.places(anchors));
    pending = Promise.withResolvers();
    await button(dialog, 'Retry').click();
    await held(page, probe);
    pending.resolve({ needsSetup: false, householdId: 'first' });
    await dialog.getByLabel('Username').fill('draft');
    probe.expectStill(before, await probe.places(anchors));
    pending = Promise.withResolvers();
    await recheck(page);
    await probe.settle();
    pending.resolve({ status: 503 });
    await probe.settle();
    const username = dialog.getByLabel('Username');
    expect(await username.evaluate(input => Boolean(input.value))).toBe(true);
    const firstField = await username.elementHandle();
    const obsolete = Promise.withResolvers();
    pending = obsolete;
    await recheck(page);
    await probe.settle();
    pending = Promise.withResolvers();
    await page.evaluate(() => {
      history.pushState({ key: 'replacement', idx: 1 }, '', '/notes/');
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    });
    await probe.settle();
    expect(await firstField.evaluate(input => input.isConnected)).toBe(true);
    pending.resolve({ needsSetup: false, householdId: 'second' });
    await expect.poll(() => firstField.evaluate(input => input.isConnected)).toBe(false);
    const secondField = await username.elementHandle();
    obsolete.resolve({ needsSetup: false, householdId: 'first' });
    await probe.settle();
    expect(await secondField.evaluate(input => input.isConnected && !input.value)).toBe(true);
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) {
  test(`second invitation wins a delayed lookup at ${width}`, async ({ page }) => {
    const first = Promise.withResolvers();
    const probe = await openHeld(page, { name: 'invite-race', width, url: '/invite/first', answer: url => {
      if (url.pathname.endsWith('/invite/first')) return first.promise;
      if (url.pathname.endsWith('/invite/second')) return { username: 'Second', requiresCode: false };
    } });
    const selectors = [...anchors, '.auth-horizon'];
    const before = await held(page, probe, selectors);
    await next(page);
    await expect(page.getByText('Welcome, Second')).toBeVisible();
    first.resolve({ username: 'First', requiresCode: true });
    await probe.settle();
    await expect(page.getByText('Welcome, Second')).toBeVisible();
    await expect(page.locator('.auth-card input')).toHaveCount(3);
    probe.expectStill(before, await probe.places(selectors));
    await probe.expectNoShift();
  });

  test(`setup hands off to scoped check and retry stays denied at ${width}`, async ({ page }) => {
    const setup = Promise.withResolvers(), session = Promise.withResolvers();
    let attempts = 0;
    const probe = await openHeld(page, { name: 'gate', width, url: '/admin/content/art', answer: url => {
      if (url.pathname.endsWith('/auth/context')) return setup.promise;
      if (url.pathname.endsWith('/auth/me')) return ++attempts === 1 ? session.promise : { status: 403 };
    } });
    await expect(page.locator('.ds-boot--app')).toBeVisible();
    await probe.settle();
    const before = await probe.places(['#root']);
    setup.resolve({ needsSetup: false, householdId: 'home', sessionMode: 'scoped' });
    const slot = page.getByLabel('Loading session');
    await expect(slot).toBeVisible();
    await expect(slot.locator('[aria-hidden=true] .ds-skeleton')).toHaveCount(3);
    await probe.settle();
    session.resolve({ status: 503 });
    await expect(page.getByRole('alert')).toBeVisible();
    await button(page, 'Retry').press('Enter');
    await expect(page.getByText('Access denied')).toBeVisible();
    await expect(button(page, 'Retry')).toHaveCount(0);
    await expect(page.locator('.art-library__bar')).toHaveCount(0);
    probe.expectStill(before, await probe.places(['#root']));
    await probe.expectNoShift();
  });
}
