// An invite clears the target account's password and returns the link that sets
// a new one. This drives the real router, token resolver, AuthService and account
// repository over an in-memory store, on the path with no live browser policy:
// the one where a signed-in member could once take over an administrator.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { signToken } from '#system/auth/jwt.mjs';

const jwtSecret = 'fixture-secret';
const jwtConfig = { issuer: 'fixture', algorithm: 'HS256', expiry: '1h' };
const roles = { sysadmin: { apps: ['*'] }, admin: { apps: ['admin'] }, member: { apps: ['fitness'] } };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function fixture() {
  const profiles = new Map([
    ['administrator-1', { username: 'administrator-1', household_id: 'default', roles: ['sysadmin'] }],
    ['member-1', { username: 'member-1', household_id: 'default', roles: ['member'] }],
  ]);
  const records = new Map([
    ['account/login:administrator-1', { password_hash: 'digest:administrator', last_login: '2026-01-01T00:00:00.000Z' }],
    ['account/login:member-1', { password_hash: 'digest:member' }],
  ]);
  const writes = [];
  const dataService = { user: {
    read: (path, username) => path === 'profile' ? profiles.get(username) ?? null : records.get(`${path}:${username}`) ?? null,
    write: (path, value, username) => { writes.push({ path, username }); records.set(`${path}:${username}`, value); return true; },
  } };
  const configService = { getAllUserProfiles: () => profiles, getDefaultHouseholdId: () => 'default' };
  const authService = new AuthService({
    accounts: new DataServiceAuthAccountRepository({ dataService, configService }),
    authentication: new NodeAuthenticationPrimitives(), logger: quiet,
  });
  const app = express().use(express.json());
  // The home network marks every request sysadmin before any token is read.
  app.use((req, _res, next) => { req.roles = ['sysadmin']; req.householdId = 'default'; next(); });
  app.use(tokenResolver({ jwtSecret, jwtConfig }));
  app.use('/api/v1/auth', createAuthRouter({ authService, jwtSecret, jwtConfig, roles, authPublicContext: { get: () => ({}) }, logger: quiet }));
  const tokenFor = username => signToken({ sub: username, hid: 'default', roles: profiles.get(username).roles }, jwtSecret,
    { issuer: jwtConfig.issuer, algorithm: jwtConfig.algorithm, expiresIn: '1h' });
  const invite = (username, target) => {
    const call = request(app).post('/api/v1/auth/invite').send({ username: target });
    return username ? call.set('Authorization', `Bearer ${tokenFor(username)}`) : call;
  };
  return { app, invite, writes, login: username => records.get(`account/login:${username}`), authService };
}

describe('POST /api/v1/auth/invite', () => {
  it('refuses a signed-in member and leaves the administrator password record unchanged', async () => {
    const { invite, writes, login, authService } = fixture();
    const before = structuredClone(login('administrator-1'));
    const res = await invite('member-1', 'administrator-1');
    expect(res.status).toBe(403);
    expect(res.body.inviteUrl).toBeUndefined();
    expect(login('administrator-1')).toEqual(before);
    expect(writes).toEqual([]);
  });

  it('refuses a member inviting themselves or another member, writing nothing', async () => {
    const { invite, writes, login } = fixture();
    expect((await invite('member-1', 'member-1')).status).toBe(403);
    expect(login('member-1')).toEqual({ password_hash: 'digest:member' });
    expect(writes).toEqual([]);
  });

  it('refuses a caller with no session even on the home network', async () => {
    const { invite, writes } = fixture();
    expect((await invite(null, 'administrator-1')).status).toBe(401);
    expect(writes).toEqual([]);
  });

  it('lets an administrator create an invite, which is what resets the password', async () => {
    const { invite, login } = fixture();
    const res = await invite('administrator-1', 'member-1');
    expect(res.status).toBe(200);
    expect(res.body.inviteUrl).toMatch(/^\/invite\/[0-9a-f]{64}$/);
    expect(login('member-1')).toMatchObject({ password_hash: null, invited_by: 'administrator-1', invite_token: res.body.inviteUrl.slice('/invite/'.length) });
  });

  it('lets the invited person accept and sign in with the new password', async () => {
    const { app, invite, login } = fixture();
    const { body } = await invite('administrator-1', 'member-1');
    const link = `/api/v1/auth${body.inviteUrl}`;
    expect((await request(app).get(link)).body).toMatchObject({ username: 'member-1' });
    const accepted = await request(app).post(`${link}/accept`).send({ password: 'a new fixture password' });
    expect(accepted.status).toBe(200);
    expect(accepted.body.token).toEqual(expect.any(String));
    expect(login('member-1')).toMatchObject({ invite_token: null, password_hash: expect.any(String) });
    expect((await request(app).get(link)).status).toBe(404);
  });
});
