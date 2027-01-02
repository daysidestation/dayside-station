import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const profile = { member: { username: 'fixture', display_name: 'Alpha', roles: ['member'], type: 'family_member' } };
const access = { catalogAvailable: true, householdId: 'home', subjects: [{ kind: 'person', profileKey: 'fixture', id: 'a' }] };
const context = { needsSetup: false, householdId: 'home', user: { sub: 'one', hid: 'home' },
  browserAccess: { signedIn: true, apps: ['admin'] } };

for (const width of [360, 1440]) for (const first of ['profile', 'access', 'account', 'legacy']) {
  test(`Member editor ${first} first at ${width}`, async ({ page, browserName }) => {
    const reads = { profile: Promise.withResolvers(), access: Promise.withResolvers(), context: { promise: context } };
    const probe = await openHeld(page, {
      width, name: 'Member editor ' + first, url: '/admin/household/members/fixture',
      answer: ({ pathname }) => {
        if (pathname.endsWith('/auth/context')) return reads.context.promise;
        if (pathname.endsWith('/admin/household/members/fixture')) return reads.profile.promise;
        if (pathname.endsWith('/admin/access')) return reads.access.promise;
      },
    });
    const editor = page.getByRole('region', { name: 'Member editor' });
    const roles = editor.getByPlaceholder('Select roles');
    const name = editor.getByLabel('Display Name', { exact: true });
    const auth = editor.getByRole('tab', { name: 'Auth', exact: true });
    const retry = editor.getByRole('button', { name: /retry|try again/i });
    await expect(editor.locator('.ds-skeleton').first()).toBeVisible();
    await probe.settle();
    if (first === 'access') {
      reads.access.resolve(access);
      await probe.settle();
      await expect(editor.locator('.ds-skeleton').first()).toBeVisible();
      reads.profile.resolve({ status: 400 });
      await expect(retry).toBeVisible();
      reads.profile = Promise.withResolvers();
      await retry.click();
      await expect(editor.locator('.ds-skeleton').first()).toBeVisible();
    }
    reads.profile.resolve(profile);
    await expect(name).toHaveValue('Alpha');
    if (first === 'account') {
      const old = reads.access;
      reads.context = Promise.withResolvers();
      reads.profile = Promise.withResolvers();
      reads.access = { promise: { ...access, mode: 'warn' } };
      await page.evaluate(() => {
        history.pushState({ key: 'next', idx: 1 }, '', location.pathname + '/');
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      });
      await expect(page.locator('.admin-content[inert] input').first()).toBeAttached();
      reads.context.resolve({ ...context, user: { sub: 'two', hid: 'home' } });
      await expect(name).toHaveCount(0);
      await expect(editor.locator('.ds-skeleton').first()).toBeVisible();
      reads.profile.resolve({ member: { ...profile.member, display_name: 'Beta' } });
      await expect(name).toHaveValue('Beta');
      old.resolve(access);
      await auth.click();
      await probe.settle();
      await expect(roles).toBeEditable();
      await expect(editor.getByTestId('member-place')).toBeVisible();
      return;
    }
    await name.fill('Draft');
    await auth.click();
    await expect(roles).toHaveJSProperty('readOnly', true);
    if (first === 'profile' || first === 'legacy') {
      await roles.focus();
      await probe.settle();
      const anchors = ['.ds-action-bar', '[role=tablist]', 'input[placeholder="Select roles"]', '[data-member-auth-status]'];
      const before = await probe.places(anchors);
      const check = async () => {
        await probe.settle();
        const after = await probe.places(anchors);
        probe.expectStill(before, after);
        console.log(width, 'movement', Math.max(...anchors.flatMap(key =>
          ['top', 'left'].map(side => Math.abs(before[key][side] - after[key][side])))));
      };
      await expect(editor.locator('.ds-slot--loading')).toBeVisible();
      await expect(editor.locator('[aria-hidden=true] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
      if (first === 'legacy') {
        reads.access.resolve({ ...access, mode: 'warn' });
        await expect(roles).toBeEditable();
        await expect(roles).toBeFocused();
        await expect(editor.getByTestId('member-place')).toBeVisible();
      } else {
        reads.access.resolve({ status: 400 });
        await expect(editor.getByRole('alert')).toBeVisible();
        await expect(roles).toBeFocused();
        await check();
        reads.access = Promise.withResolvers();
        await retry.press('Enter');
        await expect(editor.locator('.ds-slot--loading')).toBeFocused();
        await check();
        reads.access.resolve(access);
        await expect(editor.getByRole('link', { name: /Review role assignments/ })).toBeVisible();
      }
      await check();
      if (browserName === 'chromium') await probe.expectNoShift();
    }
    if (first !== 'legacy') {
      await expect(roles).toHaveJSProperty('readOnly', true);
      await expect(editor.getByTestId('member-place')).toHaveCount(0);
    }
    await editor.getByRole('tab', { name: 'Identity', exact: true }).click();
    await expect(name).toHaveValue('Draft');
  });
}

// The editor has no manual refresh button. Expose the existing resource poll
// only in this intercepted bundle, without changing production entry points.
for (const width of [360, 1440]) for (const legacy of [false, true]) {
  test(`Member editor recovers keyboard focus from ${legacy ? 'Place' : 'assignments'} at ${width}`, async ({ page }) => {
    await page.route('**/assets/index-*.js', async route => {
      const response = await route.fetch();
      const source = await response.text();
      const poll = source.match(/function ([\w$]+)\(\w=\(\)=>!0\)\{for\(const \w of \w+\)\w\(\w,!0\)/)?.[1];
      await route.fulfill({ response, body: poll ? source + `\nwindow.recheckAccess = () => ${poll}(key => key.endsWith('/admin/access'));` : source });
    });
    const warn = { ...access, mode: 'warn' };
    const next = Promise.withResolvers();
    let answer = legacy ? warn : access;
    await openHeld(page, {
      width, url: '/admin/household/members/fixture',
      answer: ({ pathname }) => {
        if (pathname.endsWith('/auth/context')) return context;
        if (pathname.endsWith('/admin/household/members/fixture')) return profile;
        if (pathname.endsWith('/admin/access')) return answer;
      },
    });
    const editor = page.getByRole('region', { name: 'Member editor' });
    await editor.getByRole('tab', { name: 'Auth', exact: true }).click();
    const assignments = editor.getByRole('link', { name: /Review role assignments/ });
    const place = editor.getByRole('link', { name: /Change it on this person/ });
    const link = legacy ? place : assignments;
    await expect(link).toBeVisible();
    if (legacy) await editor.getByRole('button', { name: 'Generate Invite Link' }).focus();
    await page.keyboard.press(legacy ? 'Tab' : 'Shift+Tab');
    await expect(link).toBeFocused();
    answer = next.promise;
    await page.evaluate(() => window.recheckAccess());
    await expect(editor).toBeFocused();
    next.resolve(legacy ? access : warn);
    await expect(legacy ? assignments : place).toBeVisible();
    await expect(editor).toBeFocused();
  });
}
