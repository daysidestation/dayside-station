// tests/unit/suite/api/auth.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';

describe('Auth Router', () => {
  it('creates a router with required dependencies', () => {
    const mockAuthService = {
      needsSetup: vi.fn(),
      setup: vi.fn(),
      login: vi.fn(),
      generateInvite: vi.fn(),
      resolveInviteToken: vi.fn(),
      acceptInvite: vi.fn(),
      getAuthConfig: vi.fn()
    };

    const router = createAuthRouter({
      authService: mockAuthService,
      jwtSecret: 'test-secret',
      jwtConfig: { issuer: 'dayside-station', expiry: '10y', algorithm: 'HS256' },
      authPublicContext: { get: vi.fn() },
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
    });

    expect(router).toBeDefined();
    expect(typeof router.get).toBe('function');
    expect(typeof router.post).toBe('function');
  });
});

describe('POST /auth/token with a session store', () => {
  it('returns the session token (carrying the sid) in the body, not a bare token', async () => {
    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    const jwt = (await import('jsonwebtoken')).default;
    const user = { username: 'kckern', householdId: 'default', roles: [] };
    const router = createAuthRouter({
      authService: { needsSetup: vi.fn(), login: vi.fn(async () => user), getAuthConfig: vi.fn() },
      jwtSecret: 'test-secret',
      jwtConfig: { issuer: 'dayside-station', expiry: '10y', algorithm: 'HS256' },
      authPublicContext: { get: vi.fn() },
      sessionStore: { create: vi.fn(() => ({ id: 'sid-1' })), revoke: vi.fn(), list: vi.fn(() => []) },
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    });
    const app = express().use(express.json()).use('/auth', router);
    const res = await request(app).post('/auth/token').send({ username: 'kckern', password: 'pw' });
    expect(res.status).toBe(200);
    // The browser stores this and sends it as a Bearer header, which wins over the cookie.
    expect(jwt.decode(res.body.token).sid).toBe('sid-1');
    expect(res.headers['set-cookie'][0]).toContain(encodeURIComponent(res.body.token));
  });
});

describe('/auth/sessions', () => {
  async function as(user) {
    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    let rows = [['s1', 'ada'], ['s2', 'ada'], ['s3', 'pat']].map(([id, username]) => ({ id, username, ip: '192.0.2.1' }));
    const drop = keep => { const before = rows.length; rows = rows.filter(keep); return before - rows.length; };
    const sessionStore = { list: () => rows, revoke: id => drop(row => row.id !== id) > 0, revokeAllExcept: id => ({ removed: drop(row => row.id === id) }) };
    const router = createAuthRouter({ authService: { getAuthConfig: vi.fn() }, jwtSecret: 'test-secret', jwtConfig: {}, authPublicContext: { get: vi.fn() },
      sessionStore, roles: { admin: { apps: ['admin'] }, member: { apps: ['fitness'] } }, logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() } });
    // Every request on the home network also carries the sysadmin network role.
    const app = express().use((req, _res, next) => { req.user = user; req.roles = ['sysadmin']; next(); }).use('/auth', router);
    return { http: request(app), left: () => rows.map(row => row.id) };
  }

  it('shows and ends only your own devices', async () => {
    const { http, left } = await as({ sub: 'ada', sid: 's1', roles: ['member'] });
    expect((await http.get('/auth/sessions')).body.sessions.map(row => row.id)).toEqual(['s1', 's2']);
    expect((await http.delete('/auth/sessions/s3')).status).toBe(404);
    expect((await http.delete('/auth/sessions/others')).body).toEqual({ removed: 1 });
    expect(left()).toEqual(['s1', 's3']);
  });

  it('lets an administrator manage every device', async () => {
    const { http, left } = await as({ sub: 'ada', sid: 's1', roles: ['admin'] });
    expect((await http.get('/auth/sessions')).body.sessions).toHaveLength(3);
    expect((await http.delete('/auth/sessions/s3')).status).toBe(200);
    expect((await http.delete('/auth/sessions/others')).body).toEqual({ removed: 1 });
    expect(left()).toEqual(['s1']);
  });
});

describe('POST /auth/invite', () => {
  const roles = { sysadmin: { apps: ['*'] }, admin: { apps: ['admin'] }, parent: { apps: ['finance'] }, member: { apps: ['fitness'] } };
  async function invite(user, { livePolicy = null } = {}) {
    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    const { liveBrowserAccess } = await import('#api/middleware/liveBrowserAccess.mjs');
    const generateInvite = vi.fn(async () => ({ token: 'fixture' }));
    const app = express().use(express.json());
    // The home network marks every request sysadmin; the account decides here.
    app.use((req, _res, next) => { req.user = user; req.roles = ['sysadmin']; next(); });
    if (livePolicy) app.use(liveBrowserAccess({ policy: livePolicy }));
    app.use('/auth', createAuthRouter({
      authService: { generateInvite }, jwtSecret: 's', jwtConfig: {}, roles, authPublicContext: { get: vi.fn() },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    }));
    const res = await request(app).post('/auth/invite').send({ username: 'admin' });
    return { status: res.status, body: res.body, generateInvite };
  }

  it.each([['member'], ['parent'], ['unknown']])('refuses a signed-in %s and leaves the account alone', async role => {
    const { status, generateInvite } = await invite({ sub: 'someone', roles: [role] });
    expect(status).toBe(403);
    expect(generateInvite).not.toHaveBeenCalled();
  });
  it.each([['sysadmin'], ['admin']])('lets a signed-in %s create an invite', async role => {
    const { status, body } = await invite({ sub: 'someone', roles: [role] });
    expect(status).toBe(200);
    expect(body.inviteUrl).toBe('/invite/fixture');
  });
  it('needs a signed-in account even on the home network', async () => {
    expect((await invite(undefined)).status).toBe(401);
  });
  it('accepts the live policy decision when that policy is on', async () => {
    const livePolicy = { enabled: () => true, run: async (_request, effect) => effect() };
    expect((await invite({ sub: 'owner', roles: ['owner'] }, { livePolicy })).status).toBe(200);
  });
  it('checks the account itself when that policy is off', async () => {
    expect((await invite({ sub: 'someone', roles: ['member'] }, { livePolicy: { enabled: () => false } })).status).toBe(403);
  });
});
