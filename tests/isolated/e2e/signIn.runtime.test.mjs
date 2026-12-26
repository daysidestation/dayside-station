import { expect, test } from '@playwright/test';
import { ORIGIN } from '../../../scripts/access/e2e/browser.mjs';
import { withSignedInAdmin } from './iamAdminFixture.mjs';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });

// A disposable installation checks the password. Nothing here is a route mock.
test('a wrong password says so and keeps the name, and the right one opens the page asked for', async () => {
  test.setTimeout(360_000);
  await withSignedInAdmin(async ({ page, password }) => {
    await page.context().clearCookies();
    const asked = ORIGIN + '/settings/sessions?from=link';
    await page.goto(asked, { waitUntil: 'domcontentloaded' });
    const username = page.getByLabel('Username', { exact: true });
    const field = page.getByLabel('Password', { exact: true });
    const answer = () => page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/v1/auth/session');

    await username.fill('admin');
    await field.fill('not-the-password');
    const [refused] = await Promise.all([answer(), field.press('Enter')]);
    expect(refused.status()).toBe(401);
    await expect(page.getByRole('alert')).toContainText('Invalid username or password');
    await expect(username).toHaveValue('admin');

    await field.fill(password);
    const [accepted] = await Promise.all([answer(), field.press('Enter')]);
    expect(accepted.status()).toBe(204);
    await expect(username).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Signed-in devices', exact: true })).toBeVisible();
    expect(page.url()).toBe(asked);
  });
});
