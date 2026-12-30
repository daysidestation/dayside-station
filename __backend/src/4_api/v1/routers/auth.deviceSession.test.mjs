import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver } from '../../middleware/tokenResolver.mjs';
import { createAuthRouter } from './auth.mjs';

const jwtSecret = 'test-secret';
const jwtConfig = { issuer: 'dayside', expiry: '1h', algorithm: 'HS256' };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

let rows, app;
beforeEach(() => {
  rows = new Map();
  const sessionStore = {
    create: ({ username }) => { const id = `s${rows.size + 1}`; rows.set(id, username); return { id }; },
    isActive: id => rows.has(id), touch() {}, revoke: id => rows.delete(id), list: () => [],
  };
  app = express();
  app.use(express.json(), tokenResolver({ jwtSecret, jwtConfig, sessionStore }));
  app.use('/auth', createAuthRouter({
    authService: { needsSetup: () => false, accountForDeviceOwner: username => ({ username, householdId: 'default', roles: ['sysadmin'] }) }, jwtSecret, jwtConfig, sessionStore, logger: quiet,
    authPublicContext: { get: () => ({ householdId: 'default', householdName: 'Home', setupAdmin: null }) },
    deviceOwned: id => id === 'phone',
    // Only the owned phone with its own token is somebody.
    deviceOwner: ({ deviceId, token }) => (deviceId === 'phone' && token === 'phone-token' ? { owner: 'test-parent', pairing: null } : null),
  }));
});

const ask = ({ device = 'fleet:phone', token = 'phone-token', proto = 'https', cookie } = {}) => {
  let r = request(app).post('/auth/device-session').set('X-Forwarded-Proto', proto).set('X-Dayside-Device', device);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  if (cookie) r = r.set('Cookie', cookie);
  return r.send({});
};
const cookieOf = res => res.headers['set-cookie']?.[0].split(';')[0];
const context = cookie => request(app).get('/auth/context').set('Cookie', cookie ?? '');

describe('POST /auth/device-session', () => {
  it('signs an owned device in as its owner, and pages then know who that is', async () => {
    const res = await ask();
    expect([res.status, res.body]).toEqual([200, { user: 'test-parent', renewed: true }]);
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly.*Secure/);
    expect((await context(cookieOf(res))).body.user).toEqual({ sub: 'test-parent', hid: 'default', roles: ['sysadmin'] });
    expect((await context()).body.user).toBeUndefined();
  });

  it('tells a page whether its device belongs to somebody, never to whom', async () => {
    const asked = async id => (await request(app).get('/auth/context').query({ device: id })).body;
    expect((await asked('phone')).deviceOwned).toBe(true);
    expect((await asked('tv')).deviceOwned).toBe(false);
    expect(await asked(['phone', 'tv'])).not.toHaveProperty('deviceOwned');
    expect((await context()).body).not.toHaveProperty('deviceOwned');
    expect(JSON.stringify(await asked('phone'))).not.toContain('test-parent');
  });

  it('does not tell a stranger whether a guessed device belongs to somebody', async () => {
    const outside = cookie => request(app).get('/auth/context').query({ device: 'phone' })
      .set({ 'X-Forwarded-For': '203.0.113.9', 'X-Real-IP': '203.0.113.9', Cookie: cookie ?? '' });
    expect((await outside()).body).not.toHaveProperty('deviceOwned');
    expect((await outside(cookieOf(await ask()))).body.deviceOwned).toBe(true);
  });

  it('gives a program its token in the answer, and no cookie', async () => {
    const res = await request(app).post('/auth/device-session').set({ 'X-Forwarded-Proto': 'https', 'X-Dayside-Device': 'fleet:phone', Authorization: 'Bearer phone-token' }).send({ token: true });
    expect([res.status, res.headers['set-cookie'], res.body.renewed]).toEqual([200, undefined, true]);
    expect((await request(app).get('/auth/context').set('Authorization', `Bearer ${res.body.token}`)).body.user.sub).toBe('test-parent');
  });

  it('keeps a session that still works, and replaces one that was revoked', async () => {
    const cookie = cookieOf(await ask());
    const kept = await ask({ cookie });
    expect([kept.body.renewed, kept.headers['set-cookie'], rows.size]).toEqual([false, undefined, 1]);
    rows.clear();
    expect((await context(cookie)).body.user).toBeUndefined();
    expect((await ask({ cookie })).body.renewed).toBe(true);
  });

  it("replaces somebody else's session with the owner's", async () => {
    rows.set('other', 'test-learner');
    const token = signToken({ sub: 'test-learner', hid: 'default', roles: [], sid: 'other' }, jwtSecret,
      { issuer: 'dayside', expiresIn: '1h', algorithm: 'HS256' });
    expect((await ask({ cookie: `dayside_session=${token}` })).body).toEqual({ user: 'test-parent', renewed: true });
  });

  it.each([
    ['a household device', { device: 'fleet:tablet' }], ['a wrong token', { token: 'nope' }], ['no token', { token: null }],
    ['a browser id', { device: 'browser:phone' }], ['plain http', { proto: 'http' }],
  ])('gives %s no session', async (_name, options) => {
    const res = await ask(options);
    expect([res.status, res.headers['set-cookie'], rows.size]).toEqual([401, undefined, 0]);
  });
});
