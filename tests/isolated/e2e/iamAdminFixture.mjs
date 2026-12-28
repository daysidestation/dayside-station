import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAccountFactors } from '#composition/access/accountFactors.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';
import { hashPassword } from '#system/auth/password.mjs';
import { openBrowser, ORIGIN, send } from '../../../scripts/access/e2e/browser.mjs';
import { harnessHousehold } from '../../../scripts/harness/household.mjs';
import {
  createInstallation, enforceAccess, mintRunToken, removeInstallation, withInstallation,
} from '../../../scripts/harness/installations.mjs';

const { TOTP, Secret } = createRequire(new URL('../../../__backend/src/app.mjs', import.meta.url))('otpauth');

// Enroll the invented owner before the first start, using the same factor store
// as the disposable server. The browser must supply its own password and proof.
async function enrollOwner(fixture, password, memberPassword) {
  const { dataDir, read, write } = fixture;
  await harnessHousehold(fixture);
  for (const [id, secret] of [['admin', password], ['parent', memberPassword]]) {
    const account = 'system/auth/accounts/' + id + '.yml';
    write(account, { ...read(account), passwordDigest: await hashPassword(secret) });
  }
  // This test starts on the sign-in page without a demo or parent setup journey.
  for (const file of ['demo-seed.marker', 'household/supervision/config.yml']) rmSync(join(dataDir, file), { force: true });
  const configService = {
    getDataDir: () => dataDir, getDefaultHouseholdId: () => 'default', getAllHouseholdIds: () => ['default'],
    householdExists: id => id === 'default', getHouseholdPath: path => join(dataDir, 'household', path),
  };
  const dataService = new DataService({ configService });
  const { directory } = createMembershipRuntime({ configService, dataService });
  const config = read('system/config/auth.yml').iam.factors;
  assert.equal(config?.enabled, true, 'The one-household installation needs its private factor store');
  assert.equal(config.directory, join(dataDir, '../../private/factors'));
  assert.deepEqual(config.origins, { [ORIGIN]: 'default.test' });
  const factors = createAccountFactors({ config, directory, dataRoot: dataDir });
  const { claim } = await factors.issueClaim({ householdId: 'default', accountId: 'admin' });
  const ceremony = { householdId: 'default', method: 'totp', browserId: 'browser-test', origin: ORIGIN, purpose: 'enroll' };
  const setup = await factors.begin({ ...ceremony, authorization: claim });
  const otp = new TOTP({ secret: Secret.fromBase32(setup.options.secret) });
  const enrolledAt = Date.now();
  await factors.finish({ ...ceremony, ceremonyId: setup.ceremonyId, response: otp.generate({ timestamp: enrolledAt }) });
  return async () => {
    // The code consumed at enrollment cannot be used again.
    const next = (Math.floor(enrolledAt / 30_000) + 1) * 30_000;
    if (Date.now() < next) await delay(next - Date.now());
    return otp.generate();
  };
}

export async function select(page, label, query, name) {
  const input = page.getByLabel(label, { exact: true }).and(page.locator('input:visible'));
  if (name.test(await input.inputValue())) return;
  await input.fill(query);
  await page.getByRole('option', { name }).waitFor();
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue(name);
}

export async function responseTo(page, path, act, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(reply => new URL(reply.url()).pathname === path), act(),
  ]);
  assert.equal(response.status(), status, path);
  return response;
}

async function signIn(page, password, code) {
  const button = name => page.getByRole('button', { name, exact: true });
  const identity = act => responseTo(page, '/api/v1/auth/me', act).then(reply => reply.json());
  await page.goto(ORIGIN + '/admin/household/access/effective', { waitUntil: 'domcontentloaded' });
  // Admin offers a passkey first. Choose password sign-in so this visit
  // exercises the separate verification required to open Admin.
  await button('Cancel').click();
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  const first = await identity(() => responseTo(page, '/api/v1/auth/session', () => button('Sign in').click(), 204));
  assert(!first.apps.includes('admin') && first.stepUpApps.includes('admin'));
  await page.getByRole('heading', { name: 'Verify your sign-in' }).waitFor();
  if (await button('Authenticator code').count()) await button('Authenticator code').click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await button('Continue').click();
  const prompt = page.getByLabel('Six-digit code').and(page.locator('input:visible'));
  await prompt.waitFor();
  await prompt.fill(await code());
  const verified = await identity(() => button('Verify code').click());
  assert(verified.apps.includes('admin'));
  await page.getByRole('heading', { name: 'Effective access', exact: true }).waitFor();
}

// This separate client keeps one member session across the owner's changes.
// Only a status crosses the boundary into the test or its failure report.
async function signInMember(state, password) {
  const origin = { origin: ORIGIN, 'sec-fetch-site': 'same-origin' };
  const answer = await send(state, { method: 'POST', path: '/api/v1/auth/session', headers: origin,
    body: { username: 'parent', password } });
  assert.equal(answer.status, 204);
  assert(answer.cookie, 'Expected a member session');
  const headers = { ...origin, cookie: answer.cookie };
  const identity = await send(state, { path: '/api/v1/auth/me', headers });
  assert.equal(identity.status, 200);
  assert.equal(identity.value.personId, 'parent');
  return { read: async () => (await send(state, { path: '/api/v1/automotive/service-types', headers })).status };
}

/** Run one visit. The browser talks only to the disposable installation. */
export async function withSignedInAdmin(check, { reviewedNfc = false } = {}) {
  assert(!existsSync('.env') && existsSync('frontend/dist/index.html'), 'Use a clean checkout with a built frontend');
  const password = randomBytes(26).toString('hex');
  const memberPassword = randomBytes(26).toString('hex');
  let code;
  const house = await createInstallation({ name: 'iam-admin', configure: async fixture => {
    code = await enrollOwner(fixture, password, memberPassword);
    if (reviewedNfc) {
      // The installed capture uses this receipt for a synthetic fleet with
      // no phones. The installer checks parity and records activation itself.
      const { devices } = fixture.read('household/hardware/devices.yml');
      assert(Object.values(devices).every(device => device.type === 'screen' && device.content_control?.provider !== 'phone-inbox'),
        'The empty NFC review requires a synthetic household without phones');
      fixture.write('system/auth/nfc-contract-review.yml', {
        schema: 'nfc-contract-rollout/v1', householdId: 'default', approved: true, reviewId: 'synthetic-empty-fleet', phones: [],
      });
    }
  } });
  try {
    assert.equal(house.env.DAYSIDE_TEST_MOUNT_FRONTEND, '1');
    assert.equal(new URL(house.url).hostname, '127.0.0.1');
    await enforceAccess(house);
    await withInstallation(house, async client => {
      const run = client.run(mintRunToken(house, { roles: ['oculusDei'], principal: 'observer' }).token);
      const state = { host: 'default.test', port: Number(new URL(house.url).port) };
      const browser = await openBrowser(state);
      try {
        const { page, calls } = await browser.visitor();
        let errors = 0;
        page.on('pageerror', () => { errors += 1; });
        page.setDefaultTimeout(45_000);
        await signIn(page, password, code);
        await check({ page, calls, password, signInMember: () => signInMember(state, memberPassword), outcomes: async () => {
          const logs = await run.call('GET', 'logs', { event: 'iam' });
          assert.equal(logs.status, 200);
          return logs.body.entries.filter(row => row.event === 'iam.outcome').map(row => row.data);
        } });
        assert.equal(errors, 0);
      } finally { await browser.close(); }
    });
  } finally { removeInstallation(house); }
}
