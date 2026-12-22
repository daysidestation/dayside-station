import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import yaml from 'js-yaml';
import { SetupClaims } from '#apps/auth/SetupClaims.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { YamlSetupClaimStore } from '#adapters/auth/YamlSetupClaimStore.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createTestConfigService } from '#system/config/index.mjs';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';

const password = 'correct horse';
const admin = { username: 'admin', household_id: 'default', roles: ['sysadmin'] };
let root, now, tokens, hashed;

const file = path => join(root, path);
const read = path => yaml.load(readFileSync(file(path), 'utf8'));
const write = (path, value) => {
  mkdirSync(join(file(path), '..'), { recursive: true });
  writeFileSync(file(path), yaml.dump(value));
};
/** A fresh instance over the same files, as the command and the server are separate processes. */
function station({ onHash } = {}) {
  const profiles = { admin: read('users/admin/profile.yml') };
  const configService = createTestConfigService({ system: { dataDir: root, defaultHouseholdId: 'default' }, users: profiles, households: { default: {} } });
  const dataService = new DataService({ configService });
  const authentication = {
    hashSecret: async secret => { if (secret === password) { hashed++; await onHash?.(); } return 'hash:' + secret; },
    verifySecret: async (secret, digest) => 'hash:' + secret === digest,
    createInviteToken: () => String(++tokens).padEnd(64, 'c'), createJwtSecret: () => 'signing-key',
  };
  return new AuthService({
    accounts: new DataServiceAuthAccountRepository({ dataService, configService }), authentication, logger: { info: vi.fn() },
    setupClaims: new SetupClaims({ store: new YamlSetupClaimStore({ dataService }), authentication, clock: () => now }),
  });
}
const issue = () => station().prepareClaim('admin', read('users/admin/profile.yml'));
const refusal = code => expect.objectContaining({ code });

beforeEach(() => {
  now = Date.UTC(2026, 6, 1); tokens = 0; hashed = 0;
  root = mkdtempSync(join(tmpdir(), 'setup-code-'));
  write('users/admin/profile.yml', admin);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('claiming a new installation', () => {
  it('stores only a digest and sets the password once', async () => {
    const { code } = await issue();
    expect(read('system/auth/setup-claim.yml').claim.digest).toBe('hash:' + code);
    const service = station();
    await expect(service.claim({ username: 'admin', password, code })).resolves
      .toEqual({ username: 'admin', householdId: 'default', roles: ['sysadmin'] });
    expect(read('users/admin/account/login.yml').password_hash).toBe('hash:' + password);
    expect(read('system/auth/setup-claim.yml').claim).toBeNull();
    await expect(service.claim({ username: 'admin', password, code })).rejects.toEqual(refusal('setup_complete'));
    await expect(issue()).rejects.toEqual(refusal('setup_complete'));
  });

  it('keeps the signing secret and roles the server booted with', async () => {
    const booted = { roles: { sysadmin: { apps: ['*'] } }, jwt: { secret: 'boot-secret' } };
    write('system/config/auth.yml', booted);
    const { code } = await issue();
    await station().claim({ username: 'admin', password, code });
    expect(read('system/config/auth.yml')).toEqual(booted);
  });

  it('refuses a claim when no code was issued', async () => {
    await expect(station().claim({ username: 'admin', password, code: 'guess' })).rejects.toEqual(refusal('no_live_code'));
    expect(station().needsSetup()).toBe(true);
  });

  it('refuses the right code after five wrong tries, across restarts', async () => {
    const { code } = await issue();
    for (let i = 0; i < 4; i++) {
      await expect(station().claim({ username: 'admin', password, code: 'wrong' })).rejects.toEqual(refusal('invalid_code'));
    }
    await expect(station().claim({ username: 'other', password, code })).rejects.toEqual(refusal('invalid_code'));
    await expect(station().claim({ username: 'admin', password, code })).rejects.toEqual(refusal('no_live_code'));
    expect(hashed).toBe(0);
    const next = await issue();
    await station().claim({ username: 'admin', password, code: next.code });
  });

  it('expires at fifteen minutes and a new code replaces the old one', async () => {
    const first = await issue();
    now += 15 * 60_000;
    await expect(station().claim({ username: 'admin', password, code: first.code })).rejects.toEqual(refusal('expired_code'));
    await issue();
    await expect(station().claim({ username: 'admin', password, code: first.code })).rejects.toEqual(refusal('invalid_code'));
  });

  it('lets one of two simultaneous claims through', async () => {
    const { code } = await issue();
    const service = station();
    const results = await Promise.allSettled([1, 2].map(() => service.claim({ username: 'admin', password, code })));
    expect(results.map(row => row.status)).toEqual(['fulfilled', 'rejected']);
    expect(hashed).toBe(1);
  });

  it('rechecks everything after hashing', async () => {
    let { code } = await issue();
    const replaced = station({ onHash: issue });
    await expect(replaced.claim({ username: 'admin', password, code })).rejects.toEqual(refusal('no_live_code'));
    ({ code } = await issue());
    const restored = station({ onHash: () => write('users/admin/account/login.yml', { password_hash: 'restored' }) });
    await expect(restored.claim({ username: 'admin', password, code })).rejects.toEqual(refusal('setup_complete'));
    expect(read('users/admin/account/login.yml').password_hash).toBe('restored');
  });

  it('keeps the code usable after a password that is too short or too long', async () => {
    const { code } = await issue();
    for (const bad of ['short', ' '.repeat(9), 'é'.repeat(37)]) {
      await expect(station().claim({ username: 'admin', password: bad, code })).rejects.toEqual(refusal('invalid_password'));
    }
    expect(read('system/auth/setup-claim.yml').claim.attempts).toBe(0);
    await station().claim({ username: 'admin', password, code });
  });

  it('issues codes only for an adult administrator', async () => {
    const service = station();
    await expect(service.prepareClaim('nobody', undefined)).rejects.toEqual(refusal('unknown_username'));
    await expect(service.prepareClaim('admin', { ...admin, roles: ['member'] })).rejects.toEqual(refusal('administrator_required'));
    await expect(service.prepareClaim('admin', { ...admin, birthyear: 2012 })).rejects.toEqual(refusal('adult_required'));
    await expect(service.prepareClaim('admin', { ...admin, birthyear: 1988 })).resolves.toMatchObject({ username: 'admin' });
  });

  it('fails closed on a damaged claim record', async () => {
    write('system/auth/setup-claim.yml', { schema: 'setup-claim/v1', claim: { username: 'admin' } });
    await expect(station().claim({ username: 'admin', password, code: 'x' })).rejects.toEqual(refusal('store_unreadable'));
  });
});

describe('POST /auth/claim', () => {
  const app = () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    return express().use(express.json()).use('/auth', createAuthRouter({
      authService: station(), jwtSecret: 'signing-key', authPublicContext: { get: vi.fn() }, logger,
      jwtConfig: { issuer: 'dayside-station', expiry: '1h', algorithm: 'HS256' },
    }));
  };
  it('needs the code and signs in with it', async () => {
    const { code } = await issue();
    const server = app();
    await request(server).post('/auth/claim').send({ username: 'admin', password }).expect(400);
    const refused = await request(server).post('/auth/claim').send({ username: 'admin', password, code: 'wrong' }).expect(403);
    expect(refused.body.code).toBe('invalid_code');
    expect(refused.headers['set-cookie']).toBeUndefined();
    const accepted = await request(server).post('/auth/claim').send({ username: 'admin', password, code }).expect(200);
    expect(accepted.body.token).toBeTruthy();
    await request(server).post('/auth/claim').send({ username: 'admin', password, code }).expect(403);
  });
  it('no longer offers a route that replaces the household', async () => {
    await request(app()).post('/auth/setup').send({ username: 'x', password, householdName: 'X' }).expect(404);
    expect(station().needsSetup()).toBe(true);
  });
});
