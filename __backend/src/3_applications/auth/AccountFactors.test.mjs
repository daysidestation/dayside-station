import { expect, it, onTestFinished } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { TOTP, Secret } from 'otpauth';
import { createAccountFactors } from '#composition/access/accountFactors.mjs';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';

const origin = 'https://test.example';
const scope = { householdId: 'home', accountId: 'one' };
function fixture() {
  const config = { enabled: true, directory: mkdtempSync(join(realpathSync(tmpdir()), 'm1-')), origins: { [origin]: 'test.example' } };
  onTestFinished(() => rmSync(config.directory, { recursive: true, force: true }));
  let now = 1800000000000;
  const member = { ...scope, ageClass: 'adult', active: true, revision: 1, personId: 'a' };
  const reopen = () => createAccountFactors({ config, directory: { forAccount: () => member }, clock: () => now });
  const factors = reopen();
  const register = { purpose: 'enroll', householdId: 'home', browserId: 'browser', method: 'totp', origin };
  return { member, factors, reopen, register, tick: ms => now += ms,
    code: secret => new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: now }) };
}

it('mounts adult-only claim enrollment with a browser-bound code and durable replay protection', async () => {
  const { factors, reopen, code, tick, register } = fixture();
  const { claim } = await factors.issueClaim(scope);
  const api = express().use(express.json(), (req,res,next) => { req.householdId = 'home'; next(); },
    createAuthRouter({ scopedAuth:{ accountFactors:factors, now:Date.now } }));
  const call = path => request(api).post('/factors/enroll/' + path).set('Origin', origin).set('Host', 'test.example');
  await call('options').send({ method:'totp' }).expect(403);
  const result = await call('options').send({ method:'totp', claim }).expect(200);
  expect(result.headers['cache-control']).toContain('no-store');
  const { ceremonyId, options } = result.body;
  const response = code(options.secret);
  await call('finish').set('Cookie', result.headers['set-cookie'][0].split(';')[0]).send({ ceremonyId, response }).expect(204);
  const live = reopen();
  expect(await live.currentRevision('one')).toBe(1);
  const sign = { ...register, ...scope, purpose:'sign-in', authorization:{ credentialRevision:1, membershipRevision:1 } };
  const prove = async token => live.finish({ ...sign, response:token, ceremonyId:(await live.begin(sign)).ceremonyId });
  await expect(prove(response)).rejects.toThrow();
  tick(30000);
  const both = await Promise.allSettled([prove(code(options.secret)), prove(code(options.secret))]);
  expect(both.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  await expect(live.issueClaim(scope)).rejects.toThrow();
  await live.issueClaim({ ...scope, recover:true });
  expect(await factors.currentRevision('one')).toBeNull();
});

it('refuses children, duplicate claims, unapproved origins, changed browsers and expired ceremonies', async () => {
  const { member, factors, register, code, tick } = fixture();
  member.ageClass = 'child';
  await expect(factors.issueClaim(scope)).rejects.toThrow();
  member.ageClass = 'adult';
  const start = async () => ({ ...register, authorization:(await factors.issueClaim(scope)).claim });
  await expect(factors.begin({ ...await start(), origin:'https://wrong.example' })).rejects.toThrow();
  for (const mismatch of [{ browserId:'other' }, { householdId:'other' }, { origin:'https://wrong.example' }, {}]) {
    const auth = await start();
    const { ceremonyId, options } = await factors.begin(auth);
    await expect(factors.begin(auth)).rejects.toThrow();
    const finish = { ...register, ceremonyId, response:code(options.secret) };
    if (!Object.keys(mismatch).length) tick(600000);
    await expect(factors.finish({ ...finish, ...mismatch })).rejects.toThrow();
    await expect(factors.finish(finish)).rejects.toThrow();
  }
});
