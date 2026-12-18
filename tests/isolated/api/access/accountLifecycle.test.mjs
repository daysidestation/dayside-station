import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { tokenResolver, SESSION_COOKIE } from '#api/middleware/tokenResolver.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { AccountEnrollments } from '#apps/auth/AccountEnrollments.mjs';
import { hasEligibleSuccessor } from '#apps/auth/MembershipDirectory.mjs';
import { signToken, verifyToken } from '#system/auth/jwt.mjs';

function fixture() {
  const invites = new Map();
  const credentials = new Map(['shared', 'owner', 'tee'].map(accountId => [
    accountId, { accountId, passwordDigest: 'hash:valid-password', revision: 1 },
  ]));
  let file = null;
  let now = Date.now();
  let nextId = 0;
  const members = ['a', 'b'].flatMap(householdId => [
    { personId: 'sam', ageClass: 'adult', accountId: 'shared', roles: ['member'], alias: 'sam' },
    { personId: 'teen', ageClass: 'teen', accountId: 'tee', roles: ['member'], alias: 'teen' },
    { personId: 'child', ageClass: 'child', accountId: 'child', roles: ['member'], alias: 'child' },
    { personId: 'alice', ageClass: 'adult', accountId: 'alice', roles: ['member'], alias: 'alice' },
    { personId: 'owner', ageClass: 'adult', accountId: 'owner', roles: ['owner'], alias: 'owner' },
  ].map(person => ({ ...person, householdId, active: true, revision: 1 })));
  const policies = { absoluteLifetimeMs: 10 * 365 * 86_400_000, idleTimeoutMs: null, offlineGraceMs: 30 * 86_400_000 };
  const membership = {
    forLogin: (householdId, alias) => members.find(row => row.householdId === householdId && row.alias === alias),
    forAccount: (householdId, accountId) => members.find(row => row.householdId === householdId && row.accountId === accountId),
  };
  const accountPort = Object.fromEntries([
    'listAccounts', 'getAccount', 'createOwner', 'recordLogin', 'setCredentials', 'createInvite',
    'findInvite', 'acceptInvite', 'ensureAuthenticationConfiguration', 'saveAuthenticationConfiguration', 'getAuthenticationConfiguration',
  ].map(key => [key, vi.fn()]));
  const accounts = {
    ...accountPort,
    credentialFor: accountId => credentials.get(accountId),
    replaceCredential(accountId, revision, record) {
      const value = { ...record, accountId, revision: revision + 1 };
      credentials.set(accountId, value);
      return value;
    },
  };
  let inviteId = 0, entropy = 0;
  const authentication = {
    hashSecret: async secret => 'hash:' + secret,
    verifySecret: async (secret, digest) => 'hash:' + secret === digest,
    createInviteToken: () => `enrollment-secret-${++entropy}`, createJwtSecret: () => 'test-key',
  };
  const authService = new AuthService({
    accounts, memberships: membership, logger: {}, authentication,
  });
  const makeSessions = () => new DataServiceAuthSessionStore({
    dataService: { system: {
      readStrictEntry: () => ({ found: file !== null, value: structuredClone(file) }),
      writeAtomic: (_path, value) => { file = structuredClone(value); return true; },
    } },
    clock: () => now, policyFor: () => policies, idFn: () => `session-${++nextId}`, logger: {},
  });
  const signing = { secret: 'test signing key', issuer: 'dayside-station', algorithm: 'HS256' };
  const makeApp = () => {
    const app = express();
    const sessionStore = makeSessions();
    const scopedAuth = {
      now: () => now, signingConfig: () => signing, sessionPolicy: () => policies,
      publicContext: id => ({ householdId: id, householdName: 'Test household', needsSetup: false }),
      appsFor: async () => ({ apps: ['home'], policyRevision: 2 }),
      accessService: { runAuthorized: async (_input, effect) => effect() },
      enrollment: new AccountEnrollments({
        accounts, authentication, memberships: membership, clock: () => now, id: () => `invite-${++inviteId}`,
        store: { read: id => invites.get(id) ?? [], write: (id, records) => invites.set(id, records) },
        operator: { consumeBootstrap: vi.fn() },
      }),
    };
    app.use(express.json());
    app.use((req, _res, next) => {
      req.householdId = req.hostname === 'b.example' ? 'b' : 'a';
      next();
    });
    app.use('/auth', tokenResolver({
      jwtConfig: signing, jwtSecret: signing.secret, sessionStore,
      scopedSessions: { signingConfig: () => signing, memberships: membership, credentialRevision: id => credentials.get(id)?.revision ?? null },
    }));
    app.use('/auth', createAuthRouter({ scopedAuth, authService, sessionStore, logger: {} }));
    return app;
  };
  const advance = ms => { now += ms; };
  return { makeApp, advance, signing, policies, now: () => now };
}

const target = '/auth';
const login = (app, body = { username: 'sam', password: 'valid-password' }) => request(app).post(target + '/session').send(body);
const getCookie = res => res.headers['set-cookie'][0].split(';', 1)[0];

describe('credential lifecycle is restricted to eligible people and the active tenant', () => {
  it('refuses the last owner losing authority', () => {
    const only={personId:'a',accountId:'adult-a',active:true,ageClass:'adult',roles:['owner']};
    expect(hasEligibleSuccessor([only],'a')).toBe(false);
    expect(hasEligibleSuccessor([only,{...only,personId:'b',accountId:'adult-b',ageClass:'child'}],'a')).toBe(false);
    expect(hasEligibleSuccessor([only,{...only,personId:'b'}],'a')).toBe(true);
  });
  it('issues an HttpOnly browser cookie, returns a scoped projection and revokes only its own session', async () => {
    const { makeApp } = fixture();
    const app = makeApp();
    const teen = await login(app, { username: 'teen', password: 'valid-password' });
    expect(teen.status).toBe(403);
    const response = await login(app);
    expect(response.status).toBe(204);
    expect(response.body).toEqual({});
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie'][0]).toMatch(/Max-Age=34560000.*HttpOnly.*SameSite=Lax/);
    expect(response.headers['set-cookie'][0]).not.toMatch(/Domain=/);
    const cookie = getCookie(response);
    const restarted = makeApp();
    expect((await request(restarted).get(target + '/me').set('Cookie', cookie)).body)
      .toMatchObject({ householdId: 'a', accountId: 'shared', personId: 'sam', apps: ['home'], policyRevision: 2 });
    expect((await request(restarted).get(target + '/me').set('Host', 'b.example').set('Cookie', cookie)).status).toBe(401);
    const foreign = await request(restarted).post(target + '/session').set('Host', 'b.example')
      .send({ username: 'sam', password: 'valid-password' });
    expect(foreign.status).toBe(204);
    const foreignCookie = getCookie(foreign);
    const sessions = await request(restarted).get(target + '/sessions').set('Cookie', cookie);
    expect(sessions.body.sessions).toHaveLength(1);
    expect(sessions.body.sessions[0]).toMatchObject({ householdId: 'a', current: true });
    await request(restarted).post(target + '/logout').set('Cookie', cookie).expect(200);
    await request(makeApp()).get(target + '/me').set('Cookie', cookie).expect(401);
    await request(makeApp()).get(target + '/me').set('Host', 'b.example').set('Cookie', foreignCookie).expect(200);
  });

  it('retains explicit bearer issuance and refuses a sidless human token', async () => {
    const { makeApp, signing } = fixture();
    const app = makeApp();
    const response = await request(app).post(target + '/token').send({ username: 'sam', password: 'valid-password' });
    expect(response.body.token).toBeTruthy();
    expect(response.headers['set-cookie']).toBeUndefined();
    await request(app).get(target + '/me').set('Authorization', `Bearer ${response.body.token}`).expect(200);
    const sidless = signToken({ sub: 'sam', hid: 'a', aid: 'shared' }, signing.secret, {
      issuer: signing.issuer, algorithm: signing.algorithm, expiresIn: '10h',
    });
    await request(app).get(target + '/me').set('Cookie', `${SESSION_COOKIE}=${sidless}`).expect(401);
    const payload = verifyToken(response.body.token, signing.secret);
    expect(payload).toMatchObject({ sub: 'sam', hid: 'a', aid: 'shared' });
  });

  it('lists and revokes sessions only for the verified subject through my-sessions', async () => {
    const { makeApp } = fixture();
    const app = makeApp();
    const first = await login(app);
    const second = await login(app);
    const otherAccount = await login(app, { username: 'owner', password: 'valid-password' });
    const cookie = getCookie(first);
    const roster = await request(app).get('/auth/my-sessions').set('Cookie', cookie).expect(200);
    expect(roster.body.sessions.map(row => row.id)).toEqual(['session-1', 'session-2']);
    await request(app).delete('/auth/my-sessions/session-3').set('Cookie', cookie).expect(404);
    await request(app).get('/auth/my-sessions').set('Host', 'b.example').set('Cookie', cookie).expect(401);
    await request(app).get('/auth/my-sessions?scope=household').set('Cookie', cookie).expect(400);
    await request(app).delete('/auth/my-sessions/session-1').set('Cookie', cookie).expect(200);
    await request(app).get('/auth/me').set('Cookie', cookie).expect(401);
    await request(app).get('/auth/me').set('Cookie', getCookie(second)).expect(200);
    expect(getCookie(otherAccount)).toContain('dayside_session=');
  });

  it('requires a live issuer and accepts one scoped invite through the browser endpoint', async () => {
    const { makeApp } = fixture();
    const app = makeApp();
    const memberCookie = getCookie(await login(app));
    const ownerCookie = getCookie(await login(app, { username: 'owner', password: 'valid-password' }));
    await request(app).post('/auth/invite').set('Cookie', memberCookie).send({ username: 'alice' }).expect(403);
    await request(app).post('/auth/invite').set('Cookie', ownerCookie).send({ username: 'child' }).expect(403);
    await request(app).post('/auth/claim').send({ username: 'child', password: 'password', secret: 'claim' }).expect(403);

    const issued = await request(app).post('/auth/invite').set('Cookie', ownerCookie).send({ username: 'alice' }).expect(200);
    const accept = '/auth' + issued.body.inviteUrl + '/accept';
    const password = { password: 'new-password', recipientCode: issued.body.recipientCode };
    expect(issued.body.recipientCode).toBeTruthy();
    expect(accept).not.toContain(issued.body.recipientCode);
    const lookup = await request(app).get('/auth' + issued.body.inviteUrl).expect(200);
    expect(lookup.body).not.toHaveProperty('recipientCode');
    await request(app).post(accept).send({ password: password.password }).expect(403);
    await request(app).post(accept).set('Host', 'b.example').send(password).expect(404);
    const both = await Promise.all([request(app).post(accept).send(password), request(app).post(accept).send(password)]);
    expect(both.map(outcome => outcome.status).sort()).toEqual([204, 409]);
    const accepted = both.find(outcome => outcome.status === 204);
    expect((await request(makeApp()).get('/auth/me').set('Cookie', getCookie(accepted))).body)
      .toMatchObject({ accountId: 'alice', personId: 'alice', householdId: 'a' });
  });

  it('renews cookie retention while preserving the original signed absolute lifetime', async () => {
    const { makeApp, advance, signing, policies } = fixture();
    const first = await login(makeApp());
    const sessionCookie = getCookie(first);
    const tokenFor = value => decodeURIComponent(value.slice(value.indexOf('=') + 1));
    const payload = verifyToken(tokenFor(sessionCookie), signing.secret);
    advance(399 * 86_400_000);
    const renewed = await request(makeApp()).get('/auth/me').set('Cookie', sessionCookie).expect(200);
    expect(renewed.headers['set-cookie'][0]).toContain('Max-Age=34560000');
    const renewedPayload = verifyToken(tokenFor(getCookie(renewed)), signing.secret);
    expect(renewedPayload.exp).toBe(payload.exp);
    advance(policies.absoluteLifetimeMs);
    await request(makeApp()).get('/auth/me').set('Cookie', getCookie(renewed)).expect(401);
  });
});
