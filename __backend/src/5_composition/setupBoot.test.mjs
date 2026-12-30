import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import yaml from 'js-yaml';
import { createHouseholdSetup, isEmptyInstall, serveSetup } from './setupBoot.mjs';
import { NewHouseholdFiles } from '#adapters/auth/NewHouseholdFiles.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createSecretsProvider } from '#adapters/secrets/createSecretsProvider.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { createConfigService } from '#system/config/index.mjs';
import { issueSetupCode } from '../../../tools/cli/setup-code.cli.mjs';

let base, dataDir, tz;
const at = path => join(dataDir, path);
const read = path => yaml.load(readFileSync(at(path), 'utf8'));
const write = (path, value = {}) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), yaml.dump(value)); };
const form = {
  username: 'owner', displayName: 'A Person', birthyear: 1988, householdName: 'The #1 House',
  timezone: 'Pacific/Auckland', password: 'correct horse',
};
const refusal = code => expect.objectContaining({ code });
const create = (code, changes) => createHouseholdSetup(dataDir).create({ ...form, code, ...changes });

beforeEach(() => {
  tz = process.env.TZ;
  base = mkdtempSync(join(tmpdir(), 'setup-boot-')); dataDir = join(base, 'data'); mkdirSync(dataDir);
  mkdirSync(join(base, 'frontend/dist'), { recursive: true });
  writeFileSync(join(base, 'frontend/dist/index.html'), '<title>station</title>');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  vi.restoreAllMocks(); rmSync(base, { recursive: true, force: true });
});

describe('which data folders get the setup page', () => {
  it('an empty one, also after a code was issued', async () => {
    expect(isEmptyInstall(dataDir)).toBe(true);
    write('.DS_Store');
    await issueSetupCode({ dataDir, username: 'owner' });
    expect(isEmptyInstall(dataDir)).toBe(true);
  });
  it.each(['household/household.yml', 'users/owner/profile.yml', 'system/config/system.yml', 'system/config/auth.yml',
    'system/auth/iam-rollout.yml', 'notes.txt', 'household-second/household.yml', '.hidden'])('never one that holds %s', path => {
    write(path);
    expect(isEmptyInstall(dataDir)).toBe(false);
  });
  it('never a missing or unreadable one', () => {
    expect(isEmptyInstall(join(base, 'absent'))).toBe(false);
    expect(isEmptyInstall(join(base, 'frontend/dist/index.html'))).toBe(false);
  });
});

describe('creating the first household', () => {
  it('serves setup, saves the household, and leaves files the server can start and sign in with', async () => {
    delete process.env.TZ;
    let server;
    const done = serveSetup({ dataDir, repoRoot: base, port: 0, host: '127.0.0.1', watchMs: 60_000, onListening: value => { server = value; } });
    await vi.waitFor(() => expect(server).toBeTruthy());
    const url = `http://127.0.0.1:${server.address().port}`;
    const post = body => fetch(url + '/api/v1/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    const root = await fetch(url + '/');
    expect([root.status, await root.text()]).toEqual([503, '<title>station</title>']);
    expect((await fetch(url + '/setup')).status).toBe(200);
    expect((await fetch(url + '/healthz')).status).toBe(503);
    expect((await fetch(url + '/api/v1/admin/household')).status).toBe(503);
    expect(await (await fetch(url + '/api/v1/auth/context')).json()).toMatchObject({ needsSetup: true, newHousehold: true });

    expect((await post({ ...form, code: 'guess' })).status).toBe(403);
    expect(readdirSync(dataDir)).toEqual([]);
    const { code } = await issueSetupCode({ dataDir, username: 'owner' });
    const bad = await post({ ...form, code, timezone: 'Nowhere' });
    expect([bad.status, (await bad.json()).field]).toEqual([400, 'timezone']);
    const cross = await fetch(url + '/api/v1/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' }, body: JSON.stringify({ ...form, code }) });
    expect(cross.status).toBe(403);
    expect((await post({ ...form, code })).status).toBe(201);
    await done;
    expect(process.env.TZ).toBe('Pacific/Auckland');
    await expect(fetch(url + '/healthz')).rejects.toThrow();

    expect(isEmptyInstall(dataDir)).toBe(false);
    const configService = await createConfigService(dataDir, { secretsProviderFactory: (dir, system) => createSecretsProvider(dir, system, { env: {}, logger: {} }) });
    expect(configService.getTimezone()).toBe('Pacific/Auckland');
    expect(configService.getAppPort()).toBe(3111);
    const auth = new AuthService({
      accounts: new DataServiceAuthAccountRepository({ configService, dataService: new DataService({ configService }) }),
      authentication: new NodeAuthenticationPrimitives(), logger: { info() {} },
    });
    expect(auth.needsSetup()).toBe(false);
    expect(existsSync(at('.setup'))).toBe(false);
    expect(await auth.login('owner', form.password)).toEqual({ username: 'owner', householdId: 'default', roles: ['sysadmin'] });
    expect(read('household/household.yml')).toEqual({ household_id: 'default', name: 'The #1 House', head: 'owner', users: ['owner'] });
    expect(read('users/owner/profile.yml')).toMatchObject({ type: 'owner', birthyear: 1988, display_name: 'A Person' });
    expect(read('system/auth/iam-rollout.yml')).toEqual({ enabled: false, warn: true });
    expect(read('system/setup/apps.yml').onboarding.step).toBe('services');
    expect(read('system/config/auth.yml').jwt.secret).toMatch(/^[a-f0-9]{128}$/);
  });

  it('stops serving setup when a household is copied in', async () => {
    let server;
    const done = serveSetup({ dataDir, repoRoot: base, port: 0, host: '127.0.0.1', watchMs: 20, onListening: value => { server = value; } });
    await vi.waitFor(() => expect(server).toBeTruthy());
    write('household/household.yml', { name: 'Restored' });
    await done;
    expect(server.listening).toBe(false);
  });

  it('needs an adult, a usable password and a safe username, without using up the code', async () => {
    const { code } = await issueSetupCode({ dataDir, username: 'owner' });
    const year = new Date().getUTCFullYear();
    await expect(create(code, { birthyear: year - 18 })).rejects.toEqual(refusal('adult_required'));
    await expect(create(code, { birthyear: '1988' })).rejects.toEqual(refusal('invalid_input'));
    await expect(create(code, { password: 'short' })).rejects.toEqual(refusal('invalid_password'));
    await expect(create(code, { householdName: 'a\nb' })).rejects.toEqual(refusal('invalid_input'));
    expect(read('system/auth/setup-claim.yml').claim.attempts).toBe(0);
    for (const username of ['../b', '.', 'A', 'a/b', '', '__proto__']) {
      await expect(async () => createHouseholdSetup(dataDir).prepare(username)).rejects.toEqual(refusal('invalid_input'));
    }
    await expect(issueSetupCode({ dataDir })).rejects.toThrow('--username');
    await expect(create(code, { username: 'other' })).rejects.toEqual(refusal('invalid_code'));
    await create(code);
  });

  it('creates one household from two simultaneous requests', async () => {
    const { code } = await issueSetupCode({ dataDir, username: 'owner' });
    const setup = createHouseholdSetup(dataDir);
    const results = await Promise.allSettled(['First', 'Second'].map(householdName => setup.create({ ...form, code, householdName })));
    expect(results.map(row => row.status)).toEqual(['fulfilled', 'rejected']);
    expect(read('household/household.yml').name).toBe('First');
  });

  it.each(['built', 'marked', 'users', 'household'])('can be run again after stopping at "%s"', async step => {
    const household = { ...form, passwordDigest: 'one', authenticationConfiguration: { jwt: { secret: 's' } } };
    const interrupted = new NewHouseholdFiles({ dataDir, onStep: at => { if (at === step) throw new Error('stopped'); } });
    expect(() => interrupted.publish(household)).toThrow('stopped');
    expect(isEmptyInstall(dataDir)).toBe(true);
    const { code } = await issueSetupCode({ dataDir, username: 'second' });
    await create(code, { username: 'second' });
    expect(read('household/household.yml').users).toEqual(['second']);
    expect(readdirSync(at('users'))).toEqual(['second']);
    const kept = existsSync(at('.setup')) ? readdirSync(at('.setup')).filter(name => name.startsWith('set-aside-')) : [];
    expect(kept.length > 0).toBe(['users', 'household'].includes(step));
    expect(existsSync(at('system/config/system.yml'))).toBe(true);
  });
});
