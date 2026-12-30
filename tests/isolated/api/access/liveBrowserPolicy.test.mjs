import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createWarningMode } from '#composition/access/accessWarningMode.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { httpMiddlewareOperations } from '#system/http/terminalHttpMount.mjs';

it('declares the live browser check as middleware with no HTTP operations of its own', () => {
  expect(httpMiddlewareOperations(liveBrowserAccess({ policy: { enabled: () => false } }))).toEqual([]);
});

function fixture({ watchBrowserEntry, route } = {}) {
  const state = { config: { enabled: true }, sessions: [{ id: 'session', username: 'adult' }], effects: 0, audit: [], auditAvailable: true,
    profile: { household_id: 'home', birthyear: 1980, roles: ['sysadmin'], type: 'owner' } };
  const sessionStore = { list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {} };
  const policy = createLiveBrowserPolicy({
    dataService: {
      system: {
        readStrictEntry: () => ({ found: !!state.config, value: state.config }),
        writeAtomic(path, record) {
          if (!state.auditAvailable) return false;
          state.audit.push({ path, record });
          return true;
        },
      },
      household: { readStrictEntry: () => ({ found: true, value: { household_id: 'home', head: 'adult', users: ['adult'] } }) },
      user: { readStrictEntry: () => ({ found: true, value: state.profile }) },
    },
    configService: { getAllHouseholdIds: () => ['home'] }, sessionStore,
  });
  const app = express();
  app.use((req, res, next) => { req.householdId = 'home'; req.roles = ['sysadmin']; next(); });
  const jwtConfig = { issuer: 'dayside-station', algorithm: 'HS256' };
  app.use(tokenResolver({ jwtSecret: 'fixture', jwtConfig, sessionStore }));
  app.use(liveBrowserAccess({ policy, appRoutes: { admin: ['extra/*'] }, watchBrowserEntry }));
  if (route) app.get('/finance/example', (req, res, next) => route.handle(req, res, next));
  app.get('/auth/context', (req, res) => res.json(req.browserAccess ?? {}));
  app.use((req, res) => { state.effects++; res.sendStatus(204); });
  const token = (hid = 'home') => signToken({ sub: 'adult', hid, sid: 'session', roles: ['sysadmin'] }, 'fixture', { ...jwtConfig, expiresIn: '1h' });
  return { state, client: request(app), cookie: 'dayside_session=' + token(), foreign: 'dayside_session=' + token('other') };
}

it('counts only Admin and Finance entry refusals in HTTP Warn, leaving later errors to the matched route', async ({ onTestFinished }) => {
  const house = unscopedHousehold({ enabled: false, warn: true });
  onTestFinished(() => house.remove());
  const logger = { info: vi.fn(), error: vi.fn() };
  const route = { handle: (_req, res) => res.sendStatus(409) };
  const routes = new Map([[route, [{ operation: 'GET /api/v1/finance/example' }]]]);
  const mode = createWarningMode({ ...house, clock: Date.now, logger, releasePinned: true, liveEnforced: () => false,
    advise: () => ({ routes, rules: {} }) });
  onTestFinished(() => mode.close());
  const { client, cookie, foreign, state } = fixture({ watchBrowserEntry: mode.watchBrowserEntry, route });
  await client.get('/admin/private-name').set('Cookie', foreign).expect(401);
  await client.get('/finance/example?household=other').set('Cookie', cookie).expect(403);
  await client.get('/finance/example').set('Cookie', cookie).expect(409);
  await client.get('/admin/example').set('Cookie', cookie).expect(204);
  await client.get('/auth/sessions').expect(401);
  await client.get('/instruct').expect(401);
  state.config = null;
  await client.get('/extra/example').expect(503);
  await client.get('/auth/context').expect(503);

  // Switching to live updates only flushes HTTP counts. Entry checks still run.
  house.setSwitch({ enabled: true, warn: true });
  mode.check();
  await client.get('/finance/example').expect(503);
  house.setSwitch({ enabled: false, warn: false });
  mode.check();
  await client.get('/admin/example').expect(503);
  const summaries = logger.info.mock.calls.filter(([event]) => event === 'iam.warning.summary').map(([, value]) => value);
  expect(summaries).toHaveLength(2);
  expect(summaries[0]).toMatchObject({ checked: 0, wouldRefuse: 0, alreadyRefused: 4,
    alreadyRefused401: 1, alreadyRefused403: 1, alreadyRefused409: 1, alreadyRefused5xx: 1 });
  expect(JSON.parse(summaries[0].alreadyRefusedRoutes)).toEqual([
    expect.objectContaining({ path: '/api/v1/finance/example', count: 1 }),
  ]);
  expect(summaries[1].alreadyRefused).toBe(0);
  expect(JSON.stringify(summaries)).not.toContain('private-name');
});

it('changes enforcement in both directions on the same running listener without discarding sessions', async () => {
  const { state, client, cookie } = fixture();
  await client.get('/admin/example').expect(401);
  await client.get('/admin/example').set('Cookie', cookie).expect(204);
  state.config.enabled = false;
  await client.get('/admin/example').expect(204);
  state.config.enabled = true;
  await client.get('/admin/example').expect(401);
  await client.get('/finance/data').set('Cookie', cookie).expect(204);
  expect(state.effects).toBe(3);
  expect(state.audit).toContainEqual(expect.objectContaining({
    path: expect.stringMatching(/^auth\/audit\/[0-9a-f-]+$/),
    record: expect.objectContaining({ action: 'admin.enter', requestId: expect.any(String) }),
  }));
  state.auditAvailable = false;
  await client.post('/auth/invite').set('Cookie', cookie).expect(503);
  expect(state.effects).toBe(3);
});

it('rejects stale identities and foreign sessions before protected effects, including aliases', async () => {
  const { state, client, cookie, foreign } = fixture();
  for (const path of ['/ADMIN', '/finance', '/cost/dashboard', '/pressure-mats', '/extra/x', '/home-assistant/admin', '/auth/sessions']) {
    await client.get(path).set('Cookie', foreign).expect(401);
  }
  await client.post('/auth/invite').expect(401);
  state.profile.roles = ['member'];
  await client.get('/admin').set('Cookie', cookie).expect(403);
  state.profile.roles = ['sysadmin'];
  state.sessions[0].username = 'other';
  await client.get('/finance').set('Cookie', cookie).expect(401);
  state.sessions.length = 0;
  await client.get('/admin').set('Cookie', cookie).expect(401);
  expect(state.effects).toBe(0);
  await client.get('/status').expect(204);
});

it('holds a protected route on invalid or removed configuration and accepts an explicit off', async () => {
  const { state, client } = fixture();
  await client.get('/admin').expect(401);
  state.config = null;
  await client.get('/admin').expect(503);
  state.config = { enabled: 'false' };
  await client.get('/admin').expect(503);
  state.config = { enabled: false };
  await client.get('/admin').expect(204);
});

it('publishes the current decision to the sign-in screen only when enabled', async () => {
  const { state, client, cookie } = fixture();
  await client.get('/auth/context').expect(200, { signedIn: false, apps: [] });
  await client.get('/auth/context').set('Cookie', cookie).expect(200, { signedIn: true, apps: ['admin', 'finance'] });
  state.config.enabled = false;
  await client.get('/auth/context').expect(200, {});
});

it('reads the operator switch and revocations from real YAML on successive requests', async ({ onTestFinished }) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { DataService } = await import('#adapters/persistence/files/DataService.mjs');
  const { DataServiceAuthSessionStore } = await import('#adapters/auth/DataServiceAuthSessionStore.mjs');
  const { setBrowserPolicy } = await import('../../../../tools/cli/iam-rollout.mjs');
  const root = mkdtempSync(join(tmpdir(), 'dayside-live-switch-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const configService = { getDataDir: () => root, getAllHouseholdIds: () => ['home'],
    getHouseholdPath: path => join(root, 'household', path) };
  const dataService = new DataService({ configService });
  dataService.household.writeAtomic('household', { household_id: 'home', head: 'adult', users: ['adult'] }, 'home');
  dataService.user.writeAtomic('profile', { household_id: 'home', birthyear: 1980, roles: ['sysadmin'], type: 'owner' }, 'adult');
  const sessionStore = new DataServiceAuthSessionStore({ dataService, logger: {} });
  const user = { sub: 'adult', sid: sessionStore.create({ username: 'adult' }).id, hid: 'home', expiresAt: Date.now() + 60000 };
  const policy = createLiveBrowserPolicy({ dataService, configService, sessionStore });
  const app = express();
  app.use((req, res, next) => { req.householdId = 'home'; if (req.get('x-fixture')) req.user = user; next(); });
  app.use(liveBrowserAccess({ policy }));
  app.get('/admin', (req, res) => res.sendStatus(204));
  const client = request(app);
  expect(setBrowserPolicy('status', root)).toBe('unconfigured');
  await client.get('/admin').expect(204);
  expect(setBrowserPolicy('on', root)).toBe('on');
  await client.get('/admin').expect(401);
  await client.get('/admin').set('x-fixture', 'yes').expect(204);
  sessionStore.revoke(user.sid);
  await client.get('/admin').set('x-fixture', 'yes').expect(401);
  expect(setBrowserPolicy('off', root)).toBe('off');
  await client.get('/admin').expect(204);
});
