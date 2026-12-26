import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createAccountFactors } from '#composition/access/accountFactors.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';

const user = { householdId: 'home', accountId: 'adult', personId: 'sam', username: 'sam', credentialRevision: 1, membershipRevision: 2 };
const origin = 'https://home.example';
const cookie = res => res.headers['set-cookie'][0].split(';')[0];
function fixture(config, start = Date.now()) {
  let file, now = start;
  const clock = () => now;
  const sessionStore = new DataServiceAuthSessionStore({ clock, logger: {}, dataService: { system: {
    readStrictEntry: () => ({ found: !!file, value: structuredClone(file) }),
    writeAtomic: (_, value) => { file = structuredClone(value); return true; },
  } } });
  const signingConfig = () => ({ secret: 'test-key', algorithm: 'HS256', issuer: 'test' });
  const memberships = { forAccount: () => ({ ...user, roles: [], revision: 2, active: true, ageClass: 'adult' }) };
  const app = express();
  app.use(express.json(), (req, _, next) => { req.householdId = 'home'; next(); });
  app.use(tokenResolver({ jwtConfig: signingConfig(), jwtSecret: 'test-key', sessionStore, scopedSessions: { signingConfig, memberships } }));
  let pending;
  const accountFactors = config ? createAccountFactors({ config, directory: memberships, clock }) : {
    begin(input) {
      pending = input;
      return { ceremonyId: 'xyz', options: {} };
    },
    finish(input) {
      const saved = pending;
      pending = null;
      if (!saved || input.browserId !== saved.browserId || input.origin !== origin || input.purpose !== saved.purpose) throw Error();
      return { ...user, method: saved.method, authMethod: saved.method === 'totp' ? 'password-totp' : 'passkey', factorRevision: 4 };
    },
  };
  app.use(createAuthRouter({ sessionStore, logger: {}, scopedAuth: { now: clock, signingConfig, accountFactors },
    authService: { login: ({password}) => password === 'valid' ? user : null, factorAccount: () => user } }));
  const post = (path, token = '', host = origin) => request(app).post('/factors/session/' + path)
    .set('Origin',host).set('Host','home.example').set('Cookie',token);
  return { post, app, clock, accountFactors, sessionStore, rows: () => file?.sessions ?? [], advance: () => { now += 10000; } };
}

it.each(['passkey', 'totp'])('issues a scoped %s session once', async method => {
  const { post, rows } = fixture();
  const start = await post('options').send({ method, username: 'sam', password: 'valid', purpose: 'sign-in' }).expect(200);
  expect(cookie(start)).toMatch(/^__Host-dayside_factor=/);
  const finish = () => post('finish',cookie(start)).send({ ceremonyId: 'xyz', purpose: 'sign-in', response: '123456' });
  const statuses = (await Promise.all([finish(), finish()])).map(r => r.status);
  expect(statuses.filter(s => s === 204)).toHaveLength(1);
  expect(rows()).toMatchObject([{ authMethod: method === 'totp' ? 'password-totp' : 'passkey', factorRevision: 4 }]);
});
it('refuses incorrect password and foreign origin without session writes', async () => {
  const { post, rows } = fixture();
  await post('options').send({ username:'sam', method:'totp', password:'bad', purpose:'sign-in' }).expect(401);
  const start = await post('options').send({ username:'sam', method:'passkey', purpose:'sign-in' }).expect(200);
  const denied = await post('finish',cookie(start),'https://other.example').send({ ceremonyId:'xyz',purpose:'sign-in' });
  expect(denied.status).toBeGreaterThanOrEqual(400);
  expect(denied.headers['set-cookie']).toBeUndefined();
  expect(rows()).toEqual([]);
});
it.each([false,true])('rotates the session without extending its deadline, revoked=%s', async revoked => {
  const { app, post, rows, advance, sessionStore } = fixture();
  const login = await request(app).post('/session').send({ username:'sam',password:'valid' }).expect(204);
  expect(login.headers['x-dayside-session-id']).toBeTruthy();
  const before = rows()[0];
  await post('options',cookie(login)).send({ method:'passkey', purpose:'step-up' }).expect(200);
  advance();
  if (revoked) sessionStore.revoke({ sid:before.id, householdId:'home', accountId:'adult' });
  const result = await post('finish',cookie(login)).send({ ceremonyId:'xyz', purpose:'step-up',response:{} });
  if (revoked) {
    expect(result.headers['set-cookie']).toBeUndefined();
    expect(rows()).toEqual([]);
    return;
  }
  expect(result.status).toBe(204);
  expect(rows()).toMatchObject([{ absoluteDeadline:before.absoluteDeadline, authMethod:'passkey' }]);
  expect(rows()[0].id).not.toBe(before.id);
});

it('rejects a code reused after reopening the installed factor repository', async ({ onTestFinished }) => {
  const { TOTP, Secret } = createRequire(new URL('../../../../__backend/src/app.mjs', import.meta.url))('otpauth');
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'factor-session-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const config = { enabled: true, origins: { [origin]: 'home.example' }, directory };
  const { post, accountFactors, clock, advance, rows } = fixture(config);
  const { claim } = await accountFactors.issueClaim(user);
  const enroll = { purpose: 'enroll', method: 'totp', householdId: 'home', browserId: 'enroll', origin };
  const { ceremonyId, options } = await accountFactors.begin({ ...enroll, authorization: claim });
  const otp = new TOTP({ secret: Secret.fromBase32(options.secret) });
  await accountFactors.finish({ ...enroll, ceremonyId, response: otp.generate({ timestamp: clock() }) });
  advance(); advance(); advance();
  const response = otp.generate({ timestamp: clock() });
  async function submit(call) {
    const purpose = 'sign-in';
    const opened = await call('options').send({ purpose, method: 'totp', username: 'sam', password: 'valid' }).expect(200);
    return call('finish', cookie(opened)).send({ purpose, ceremonyId: opened.body.ceremonyId, response });
  }
  expect((await submit(post)).status).toBe(204);
  expect(rows()).toMatchObject([{ authMethod:'password-totp', factorRevision:1 }]);
  const again = fixture(config, clock());
  expect((await submit(again.post)).status).toBe(401);
  expect(again.rows()).toEqual([]);
});

it('limits repeated password attempts across ceremonies on the same account', async () => {
  const { post, rows, advance } = fixture();
  const attempt = () => post('options').send({ method:'totp', username:'sam', password:'wrong', purpose:'sign-in' });
  for (let i = 0; i < 10; i++) await attempt().expect(401);
  await attempt().expect(429);
  for (let i = 0; i < 6; i++) advance();
  await attempt().expect(401);
  expect(rows()).toEqual([]);
});
