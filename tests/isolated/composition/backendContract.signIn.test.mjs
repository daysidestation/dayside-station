import { expect, it, vi } from 'vitest';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { backendArea, logger } from './backendContractFixture.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

const base = '/api/v1/auth', password = 'sample-password';
const refusal = (code, status) => Object.assign(new Error(code), { code, status });

// The real sign-in router. Accounts, sessions and invitations are ports.
async function setup() {
  let live = true;
  const user = { accountId: 'member', personId: 'member', householdId: 'home' }, session = { id: 'session', expiresAt: 10_000_000 };
  const sessionStore = { create: vi.fn(() => session), resolve: () => live ? session : null, revoke: vi.fn(({ sid }) => { if (sid !== 'session') return false; live = false; return true; }),
    list: () => [{ id: 'session' }], revokeAllExcept: vi.fn(() => ({ revoked: 2 })) };
  const authService = { login: vi.fn(async ({ password: given }) => given === password ? user : null), factorAccount: () => ({ ...user, username: 'pat', credentialRevision: 1 }) };
  const enrollment = { claim: vi.fn(async ({ secret }) => { if (secret !== 'code') throw refusal('forbidden', 403); return user; }), issueInvite: vi.fn(async () => ({ secret: 'sample', recipientCode: '1234' })),
    lookupInvite: vi.fn(async ({ secret }) => secret === 'sample' ? { username: 'pat' } : null), acceptInvite: vi.fn(async () => user) };
  const context = { needsSetup: false }, support = { ok: true };
  const scopedAuth = {
    enabledFor: req => req.get('X-Older-Household') === undefined, boundFor: () => true, now: () => 1000, signingConfig: () => ({ secret: 'sample-signing-key', issuer: 'sample', algorithm: 'HS256' }),
    publicContext: () => context,
    // One phone that somebody owns, with its own token.
    appsFor: async () => ({ apps: ['school'], stepUpApps: [], policyRevision: 1 }), sessionPolicy: () => ({ offlineGraceMs: null }), enrollment,
    support: { request: async () => ({ ...support, requestId: 'request-1' }), approve: async () => ({ ...support, supportId: 'support-1' }), count: async () => ({ ...support, result: 1 }) },
    accountFactors: { begin: vi.fn(async () => ({ ceremonyId: 'sample' })), finish: vi.fn(async ({ purpose }) => purpose === 'enroll' ? {} : { ...user, credentialRevision: 1, authMethod: 'passkey', factorRevision: 1 }) },
    // Managing other people's sessions and invitations stays with the decision service.
    accessService: { runAuthorized: async ({ action, ctx }, effect) => {
      if (action !== 'access.sessions.self' && ctx.actor.id !== 'admin') throw refusal('forbidden', 403);
      return effect();
    } },
  };
  // Pat's own phone, and its lock.
  const deviceOwner = ({ deviceId, token }) => deviceId === 'phone' && token === 'phone-token' ? 'pat' : null;
  const deviceProofs = { hasActiveKey: async () => true, issueChallenge: () => ({ ok: true, challenge: { id: 'c-1', nonce: 'sample', expiresAt: '2026-12-24T12:00:00.000Z' } }),
    verifyProof: async ({ proof }) => proof.signature === 'signed' ? { ok: true, actor: { userId: 'pat' } } : { ok: false } };
  const area = await backendArea({ paths: [base], count: 28, mount: app => app.use(base, (req, _res, next) => {
    if (req.get('X-On-Phone')) req.authIdentity = { ...req.authIdentity, session: { ...req.authIdentity.session, deviceId: 'phone' } };
    next();
  }, createAuthRouter({
    authService, sessionStore, scopedAuth, deviceOwner, deviceProofs, logger, jwtSecret: 'sample-signing-key', jwtConfig: {},
    authPublicContext: { getContext: () => ({ older: true }), needsSetup: () => false } })) });
  return { ...area, context, support, sessionStore, enrollment, authService };
}
const send = value => request => request.send(value);
const sameSite = value => request => request.set('Host', 'home.example').set('Origin', 'https://home.example').send(value);

it('lists every sign-in route, and signing in needs no permission', async () => {
  const f = await setup(), { allowed } = f;
  const login = { username: 'pat', password };
  expect(f.compiled.permissions).toEqual([]);
  for (const path of ['/session', '/token']) {
    await allowed(null, 'post', base + path, { build: send({}), status: 400 });
    await allowed(null, 'post', base + path, { build: send({ ...login, password: 'wrong' }), status: 401 });
  }
  expect(f.sessionStore.create).not.toHaveBeenCalled();
  const signedIn = await allowed(null, 'post', base + '/session', { build: send(login), status: 204 });
  expect(signedIn.headers['set-cookie'][0]).toContain('HttpOnly');
  await allowed(null, 'post', base + '/token', { build: send(login) });
  await allowed(null, 'get', base + '/context');
  await allowed(null, 'get', base + '/setup-status');
  await allowed(null, 'post', base + '/setup', { build: send({ ...login, secret: 'code' }), status: 403 });
  f.context.needsSetup = true;
  await allowed(null, 'post', base + '/setup', { build: send({ ...login, secret: 'code' }), status: 204 });
  await allowed(null, 'post', base + '/claim', { build: send({ ...login, secret: 'guess' }), status: 403 });
  await allowed(null, 'post', base + '/claim', { build: send({ ...login, secret: 'code' }), status: 204 });
  await allowed(null, 'get', base + '/invite/{token}', { at: base + '/invite/other', status: 404 });
  await allowed(null, 'get', base + '/invite/{token}', { at: base + '/invite/sample' });
  await allowed(null, 'post', base + '/invite/{token}/accept', { at: base + '/invite/sample/accept', build: send({}), status: 400 });
  await allowed(null, 'post', base + '/invite/{token}/accept', { at: base + '/invite/sample/accept', build: send({ password }), status: 204 });
  // A passkey page must be the household's own.
  await allowed(null, 'post', base + '/factors/enroll/options', { build: send({}), status: 403 });
  await allowed(null, 'post', base + '/factors/enroll/options', { build: sameSite({ method: 'passkey', claim: 'sample' }) });
  await allowed(null, 'post', base + '/factors/enroll/finish', { build: sameSite({ ceremonyId: 'sample' }), status: 204 });
  await allowed(null, 'post', base + '/factors/session/options', { build: send({ purpose: 'sign-in' }), status: 401 });
  await allowed(null, 'post', base + '/factors/session/options', { build: sameSite({ purpose: 'sign-in', method: 'passkey', username: 'pat' }) });
  await allowed('member', 'post', base + '/factors/session/finish', { build: sameSite({ purpose: 'step-up', ceremonyId: 'sample' }), status: 204 });
  const phone = token => request => request.set({ 'X-Dayside-Device': 'fleet:phone', Authorization: 'Bearer ' + token, 'X-Forwarded-Proto': 'https' });
  await allowed(null, 'post', base + '/device-session', { build: phone('wrong'), status: 401 });
  await allowed(null, 'post', base + '/device-session', { build: phone('phone-token') });
  expect(f.sessionStore.create).toHaveBeenLastCalledWith(expect.objectContaining({ authMethod: 'device', deviceId: 'phone' }));
  // Only a session on a phone can be unlocked by its lock.
  await allowed(null, 'post', base + '/device-unlock', { build: send({}), status: 401 });
  await allowed('member', 'post', base + '/device-unlock', { build: send({}), status: 409 });
  const onPhone = value => request => request.set('X-On-Phone', '1').send(value);
  await allowed('member', 'post', base + '/device-unlock', { build: onPhone({}) });
  await allowed('member', 'post', base + '/device-unlock', { build: onPhone({ proof: { signature: 'forged' } }), status: 403 });
  await allowed('member', 'post', base + '/device-unlock', { build: onPhone({ proof: { signature: 'signed' } }), status: 204 });
  for (const name of ['request', 'approve', 'count']) await allowed('member', 'post', base + '/support/' + name, { build: send({}) });
  await allowed('member', 'get', base + '/me');
  await allowed('member', 'post', base + '/activity', { status: 204 });
  await allowed('member', 'get', base + '/sessions');
  await allowed('admin', 'post', base + '/invite', { build: send({ username: 'pat' }) });
  await allowed('member', 'delete', base + '/sessions/{id}', { at: base + '/sessions/others' });
  await allowed('member', 'post', base + '/logout');
  f.complete();
});

it('keeps the session list personal unless the caller has household scope', async () => {
  const { sessionStore, allowed } = await setup();
  const rows = [{ id: 'session', accountId: 'member' }, { id: 'another', accountId: 'admin' }];
  const list = vi.spyOn(sessionStore, 'list').mockImplementation(({ accountId }) =>
    rows.filter(row => !accountId || row.accountId === accountId).map(({ id }) => ({ id })));
  const mine = await allowed('member', 'get', base + '/sessions');
  expect(mine.body.sessions).toEqual([{ id: 'session', current: true }]);
  expect(list).toHaveBeenCalledWith({ householdId: 'home', accountId: 'member' });
  const household = request => request.query({ scope: 'household' });
  list.mockClear();
  await allowed('member', 'get', base + '/sessions', { build: household, status: 403 });
  expect(list).not.toHaveBeenCalled();
  const all = await allowed('admin', 'get', base + '/sessions', { build: household });
  expect(list).toHaveBeenCalledWith({ householdId: 'home' });
  expect(all.body.sessions.map(row => row.id)).toEqual(['session', 'another']);
});

it('keeps the handlers’ own checks, and refuses without changing anything', async () => {
  const f = await setup(), { allowed } = f;
  for (const [method, path, at = path] of [['get', '/me'], ['post', '/activity'], ['get', '/sessions'], ['delete', '/sessions/{id}', '/sessions/others'], ['post', '/invite'],
    ['post', '/support/request'], ['post', '/support/approve'], ['post', '/support/count']]) {
    await allowed(null, method, base + path, { at: base + at, status: 401 });
  }
  await allowed('member', 'get', base + '/sessions', { build: request => request.query({ scope: 'household' }), status: 403 });
  await allowed('member', 'get', base + '/sessions', { build: request => request.query({ scope: 'other' }), status: 400 });
  await allowed('member', 'delete', base + '/sessions/{id}', { at: base + '/sessions/others?scope=household', status: 403 });
  await allowed('member', 'delete', base + '/sessions/{id}', { at: base + '/sessions/unknown', status: 404 });
  await allowed('member', 'post', base + '/invite', { build: send({ username: 'pat' }), status: 403 });
  f.support.ok = false;
  await allowed('member', 'post', base + '/support/approve', { build: send({}), status: 403 });
  for (const effect of [f.sessionStore.create, f.sessionStore.revokeAllExcept, f.enrollment.issueInvite]) expect(effect).not.toHaveBeenCalled();
  // A household still on the older sign-in is answered by the older router.
  const older = await f.as(null).get(base + '/context').set('X-Older-Household', '1');
  expect(older.text).not.toBe((await f.as(null).get(base + '/context')).text);
});
