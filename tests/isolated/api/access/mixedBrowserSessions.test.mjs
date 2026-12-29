import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createInstalledOperator } from '#composition/access/installedOperator.mjs';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { createInstructRouter } from '#composition/instruct.mjs';
import { createScopedAuthRuntime } from '#composition/access/scopedAuth.mjs';
import { createDefaultAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';
import { foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { networkTrustResolver } from '#api/middleware/networkTrustResolver.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { hashPassword } from '#system/auth/password.mjs';

function store() {
  const files = new Map();
  return {
    readStrictEntry: key => ({ found: files.has(key), value: structuredClone(files.get(key)) }),
    read: key => files.get(key),
    writeAtomic: (key, value) => { files.set(key, structuredClone(value)); return true; },
  };
}

it('keeps scoped login, verified step-up and legacy cookie login isolated on a shared server', async ({ onTestFinished }) => {
  const { TOTP, Secret } = createRequire(new URL('../../../../__backend/src/app.mjs', import.meta.url))('otpauth');
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'mixed-browser-auth-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const origin = 'https://home.example';
  const config = createDefaultAuthenticationConfiguration('fixture-signing-key');
  config.iam = { factors: { enabled: true, origins: { [origin]: 'home.example' }, directory } };
  const dataService = { household: store(), system: store(), user: store() };
  dataService.system.writeAtomic('config/auth', config);
  dataService.household.writeAtomic('auth/memberships', {
    schema: 'household-memberships/v1', revision: 1, householdId: 'home',
    members: [{ personId: 'sam', householdId: 'home', accountId: 'adult', alias: 'sam', storageKey: 'sam',
      roles: ['owner'], active: true, ageClass: 'adult', revision: 1 }],
  });
  dataService.household.writeAtomic('auth/access', { schema: 'household-access/v1', revision: 1, grants: foundationGrants() });
  let now = Date.now();
  let lock = true, owner = 'sam';
  const deviceProofs = {
    hasActiveKey: async (id, needs) => lock && id === 'phone' && needs === 'unlock',
    issueChallenge: ({ subject }) => ({ ok: true, challenge: { id: 'c-' + subject, nonce: 'n', expiresAt: 'soon' } }),
    verifyProof: async ({ deviceId, context, subject, proof, needs }) => (deviceId === 'phone' && context === 'admin:unlock'
      && needs === 'unlock' && proof.nonceId === 'c-' + subject && proof.signature === 'finger'
      ? { ok: true, actor: { userId: 'sam' } } : { ok: false, code: 'SIGNATURE_INVALID' }),
  };
  const browserCutover = {
    requiresFactor: () => true,
    surface: () => ({ enabledFor: req => req.householdId === 'home', captureAvailability: () => () => {} }),
  };
  function mount() {
    const scopedAuth = createScopedAuthRuntime({
      configService: { getDefaultHouseholdId: () => 'home', getAllHouseholdIds: () => ['home'], householdExists: id => id === 'home' },
      dataService, enabledHouseholds: ['home'], logger: {}, browserCutover, clock: () => now,
      deviceUnlocks: ({ deviceId, username }) => username === 'sam' && deviceProofs.hasActiveKey(deviceId, 'unlock'),
    });
    const { sessionStore } = scopedAuth;
    const app = express();
    app.use(express.json(), (req, _res, next) => {
      req.householdId = req.hostname.split('.')[0];
      req.householdBinding = { mapped: !req.get('unmapped') };
      next();
    });
    const signing = { jwtSecret: config.jwt.secret, jwtConfig: config.jwt, sessionStore };
    app.use('/api/v1', networkTrustResolver({ householdRoles: { home: ['admin'] }, scopedSessions: scopedAuth.tokenOptions }));
    app.use('/api/v1', tokenResolver({ ...signing, scopedSessions: scopedAuth.tokenOptions }));
    app.get('/api/v1/identity', (req, res) => res.json({ person: req.user?.sub ?? null, roles: req.roles }));
    app.use('/api/v1', sensitiveBrowserAccess({ scopedAuth, browserCutover }));
    app.use('/api/v1', permissionGate({ roles: config.roles, appRoutes: config.app_routes }));
    app.use('/api/v1/auth', createAuthRouter({
      ...signing, scopedAuth: scopedAuth.routes, logger: { info() {} },
      deviceProofs, deviceOwner: ({ deviceId, token }) => (deviceId === 'phone' && token === 'phone-token' ? { owner, pairing: null } : null),
      authService: { login: async () => ({ username: 'old', householdId: 'legacy', roles: ['admin'] }) },
    }));
    app.use('/api/v1/instruct', createInstructRouter({
      householdId: 'home', scopedAuth, clock: () => now,
      schoolLearnerDirectory: { listLearners: () => [{ id: 'child', name: 'Casey' }] },
    }));
    app.get('/api/v1/admin/private', (req, res) => res.json({ person: req.user.sub }));
    return { app, scopedAuth };
  }
  let { app, scopedAuth } = mount();
  const credentials = { username: 'sam', password: 'fixture-password' };
  scopedAuth.accounts.seedCredential('adult', await hashPassword(credentials.password));
  const post = (path, body, cookie = '', host = 'home.example') => request(app).post('/api/v1/auth/' + path)
    .set('Host', host).set('Origin', 'https://' + host).set('Cookie', cookie).send(body);
  const get = (path, cookie, host = 'home.example') => request(app).get('/api/v1/' + path).set('Host', host).set('Cookie', cookie);
  const cookie = res => res.headers['set-cookie'][0].split(';')[0];
  await post('setup', credentials).expect(403);
  await get('admin/private', '', 'legacy.example').expect(401);
  await get('identity', '', 'legacy.example').set('unmapped', '1').expect(404);
  const legacy = cookie(await post('token', credentials, '', 'legacy.example').expect(200));
  await get('admin/private', legacy, 'legacy.example').expect(200, { person: 'old' });
  await get('admin/private', legacy).expect(401);
  await get('identity', legacy).expect(200, { person: null, roles: [] });
  await get('identity', '').set('unmapped', '1').expect(404);
  await get('identity', legacy, 'other.example').expect(200).expect(({ body }) => expect(body.person).toBeNull());
  const instruct = ['instruct/today', 'instruct/people?participantId=child&studyDay=2026-12-28'];
  const weak = cookie(await post('session', credentials).expect(204));
  await get('admin/private', weak).expect(403, { code: 'strong_sign_in_required' });
  expect((await get('auth/me', weak).expect(200)).body.stepUpApps).toEqual(['admin', 'instruct', 'auto']);

  for (const url of instruct) await get(url, weak).expect(403, { error: 'Access denied' });

  // Sam's own phone signs its pages in as Sam. That is no second factor.
  const phone = (cookie = '', { device = 'phone', token = 'phone-token', proto = 'https' } = {}) => post('device-session', {}, cookie)
    .set('X-Forwarded-Proto', proto).set('X-Dayside-Device', 'fleet:' + device).set('Authorization', 'Bearer ' + token);
  const owned = await phone().expect(200, { user: 'sam', renewed: true });
  const phoneCookie = cookie(owned);
  await get('identity', phoneCookie).expect(200).expect(({ body }) => expect(body.person).toBe('sam'));
  await get('admin/private', phoneCookie).expect(403, { code: 'strong_sign_in_required' });
  const kept = await phone(phoneCookie).expect(200, { user: 'sam', renewed: false });
  expect(kept.headers['set-cookie']).toBeUndefined();

  // Admin on the phone has its own lock: a finger or the phone's screen lock, for 15 minutes.
  await post('device-unlock', {}).expect(401);
  await post('device-unlock', {}, weak).expect(409, { code: 'no_device_lock' });
  const { body: ask } = await post('device-unlock', {}, phoneCookie).expect(200);
  expect([ask.deviceId, ask.context]).toEqual(['phone', 'admin:unlock']);
  const signed = (signature, nonceId = ask.challenge.id) => ({ proof: { keyId: 'k', nonceId, signedAt: 'now', signature } });
  await post('device-unlock', signed('guess'), phoneCookie).expect(403, { code: 'not_unlocked' });
  await post('device-unlock', signed('finger', 'c-other'), phoneCookie).expect(403);
  const unlocked = cookie(await post('device-unlock', signed('finger'), phoneCookie).expect(204));
  await get('admin/private', phoneCookie).expect(401);
  await get('admin/private', unlocked).expect(200, { person: 'sam' });
  lock = false;
  await get('admin/private', unlocked).expect(403, { code: 'strong_sign_in_required' });
  lock = true;
  const opened = now;
  now += 15 * 60_000;
  await get('admin/private', unlocked).expect(200);
  now += 1;
  await get('admin/private', unlocked).expect(403, { code: 'strong_sign_in_required' });
  await get('identity', unlocked).expect(200).expect(({ body }) => expect(body.person).toBe('sam'));
  now = opened;
  await post('logout', {}, unlocked).expect(200);
  await phone(phoneCookie).expect(200, { user: 'sam', renewed: true });
  for (const wrong of [{ device: 'tablet' }, { token: 'nope' }, { proto: 'http' }]) await phone('', wrong).expect(401);
  owner = 'nobody';
  await phone().expect(401);
  owner = 'sam';
  const { claim } = await scopedAuth.accountFactors.issueClaim({ accountId: 'adult', householdId: 'home' });
  async function enrollAndStepUp(claim, weak) {
    const setup = await post('factors/enroll/options', { method: 'totp', claim }).expect(200);
    expect(cookie(setup)).toMatch(/^__Host-dayside_enroll=/);
    const otp = new TOTP({ secret: Secret.fromBase32(setup.body.options.secret) });
    await post('factors/enroll/finish', {
      ceremonyId: setup.body.ceremonyId, response: otp.generate({ timestamp: now }),
    }, cookie(setup)).expect(204);
    now += 30000;
    const purpose = 'step-up';
    const begin = await post('factors/session/options', { method: 'totp', purpose, password: credentials.password }, weak).expect(200);
    const strong = cookie(await post('factors/session/finish', {
      purpose, ceremonyId: begin.body.ceremonyId, response: otp.generate({ timestamp: now }),
    }, weak).expect(204));
    return strong;
  }
  const strong = await enrollAndStepUp(claim, weak);
  expect((await get('auth/me', strong).expect(200)).body.apps).toEqual(['admin', 'settings', 'instruct', 'auto']);
  await get('admin/private', strong).expect(200, { person: 'sam' });
  for (const url of instruct) await get(url, strong).expect(200);
  // The phone's next start keeps the stronger session it holds.
  await phone(strong).expect(200, { user: 'sam', renewed: false });
  await get('admin/private', weak).expect(401);
  await get('admin/private', strong, 'legacy.example').expect(401);
  await get('identity', strong, 'legacy.example').expect(200).expect(({ body }) => expect(body.person).toBeNull());
  await get('admin/private', legacy, 'legacy.example').expect(200, { person: 'old' });

  const target = { householdId: 'home', personId: 'sam' };
  const authority = createInstalledOperator({
    options: { primaryHousehold: () => 'home', verifyRecovery: key => key === 'offline', consumeRecovery() {}, notifyRecovery() {},
      verifyOperator: key => key === 'private' ? { keyVersion: 1 } : null, rotateOperator() {} },
    dataService, scopedAuth,
  });
  const operator = express().use(createOperatorRouter({ authority, extractProof: req => req.get('X-Dayside-Operator-Key') }));
  await request(app).post('/recover-factor').send(target).expect(404);
  await request(operator).post('/recover-factor').send(target).expect(401);
  await get('admin/private', strong).expect(200);
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
    homes: [{ householdId: 'home', primary: true, personIds: ['sam'] }] });
  const bootstrap = () => request(operator).post('/bootstrap-installation-owner').set('X-Dayside-Operator-Key', 'private').send(target);
  await request(operator).post('/bootstrap-installation-owner').send(target).expect(401);
  await bootstrap().expect(200);
  await bootstrap().expect(403);
  expect(scopedAuth.delegation.snapshot().installationOwner).toEqual({ personId: 'sam', accountId: 'adult' });
  const recovery = await request(operator).post('/recover-factor').set('X-Dayside-Operator-Key', 'private').set('X-Dayside-Recovery-Key', 'offline')
    .send(target).expect(200);
  await get('admin/private', strong).expect(401);

  for (const url of instruct) await get(url, strong).expect(403, { error: 'Access denied' });

  // Rebuild both the session reader and factor runtime from the same stores.
  ({ app, scopedAuth } = mount());
  await get('admin/private', strong).expect(401);
  const passwordOnly = cookie(await post('session', credentials).expect(204));
  await get('admin/private', passwordOnly).expect(403, { code: 'strong_sign_in_required' });
  const restored = await enrollAndStepUp(recovery.body.claim, passwordOnly);
  await get('admin/private', restored).expect(200, { person: 'sam' });
  await post('factors/enroll/options', { method: 'totp', claim: recovery.body.claim }).expect(403);
}, 20000);
