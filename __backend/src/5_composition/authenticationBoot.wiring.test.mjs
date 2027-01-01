// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { readFileSync } from 'node:fs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { HouseholdSetup } from '#apps/auth/HouseholdSetup.mjs';
import * as configuration from '#apps/auth/defaultAuthenticationConfiguration.mjs';

// Exercise DataService's real extension selection, YAML parser and atomic
// replacement with all file operations confined to synthetic memory entries.
const files = vi.hoisted(() => new Map());
vi.mock('fs', async importOriginal => {
  const original = await importOriginal();
  const get = file => {
    if (!files.has(file)) throw Object.assign(new Error('absent'), { code: 'ENOENT' });
    return files.get(file);
  };
  const stat = file => ({ ...get(file), isSymbolicLink: () => false, isFile: () => true });
  return { ...original, default: { ...original.default,
    statSync: stat, lstatSync: stat, existsSync: () => true,
    readFileSync: file => get(file).text,
    writeFileSync: (file, text, options) => files.set(file, { text, mode: options?.mode ?? 0o644, ino: 2 }),
    renameSync: (file, to) => { files.set(to, get(file)); files.delete(file); },
    chmodSync: (file, mode) => { get(file).mode = mode; },
    unlinkSync: file => files.delete(file),
  } };
});

// Run only the authentication configuration statements, before any routes,
// listeners or other app dependencies are constructed.
const appSource = readFileSync(new URL('../app.mjs', import.meta.url), 'utf8');
const start = appSource.indexOf('// A fresh install gets the default role map');
const end = appSource.indexOf('const jwtSecret = authConfig?', start);
const boot = () => {
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const run = new Function('authService', 'dataService', ...Object.keys(configuration),
    appSource.slice(start, end) + '\nreturn authConfig;');
  return run(service, dataService, ...Object.values(configuration));
};

let root, path, dataService, service, authentication, logger;
let sequence = 0;
beforeEach(() => {
  files.clear();
  root = '/memory-example-' + (++sequence);
  dataService = new DataService({ configService: { getDataDir: () => root } });
  path = root + '/system/config/auth.yml';
  authentication = { createJwtSecret: vi.fn(() => 'sample'), verifySecret: vi.fn(),
    hashSecret: vi.fn(async () => 'sample'), createInviteToken: vi.fn() };
  logger = { info: vi.fn(), warn: vi.fn() };
  service = new AuthService({ authentication, logger,
    accounts: new DataServiceAuthAccountRepository({ dataService, configService: {}, logger }) });
});
const put = (document, file = path) => files.set(file, { text: yaml.dump(document), mode: 0o600, ino: 1 });

it('uses verified settings even if another tolerant read would fail', () => {
  const known = configuration.createDefaultAuthenticationConfiguration('invented');
  put(known);
  const read = vi.spyOn(dataService.system, 'read').mockReturnValue(null);
  const result = boot();
  expect(result.jwt).toEqual(known.jwt);
  expect(result.app_routes.admin).toEqual(known.app_routes.admin);
  expect(result.household_roles).toEqual(known.household_roles);
  expect(result.roles.sysadmin).toEqual(known.roles.sysadmin);
  expect(read).not.toHaveBeenCalled();
});

it('uses the canonical .yml path and preserves a private mode and existing installation settings on repair', () => {
  const existing = { jwt: { secret: 'invented' }, iam: { households: { example: { sessions: 'scoped' } } } };
  put(existing);
  const result = boot();
  expect(result).toMatchObject(existing);
  expect([...files.keys()]).toEqual([path]);
  expect(files.get(path).mode).toBe(0o600);
  const saved = yaml.load(files.get(path).text);
  expect(saved).toMatchObject(existing);
  expect(saved.app_routes).toEqual(configuration.createDefaultAuthenticationConfiguration('').app_routes);
});

it.each(['roles','household_roles','app_routes','jwt','secret'])('repairs a blank %s block and preserves the other settings', key => {
  const existing = configuration.createDefaultAuthenticationConfiguration('invented');
  if (key === 'secret') existing.jwt.secret = null;
  else existing[key] = null;
  put({ ...existing, extra: 'retained' });
  expect(boot()).toMatchObject({ extra: 'retained', jwt: { secret: ['jwt','secret'].includes(key) ? 'sample' : 'invented' } });
  expect(yaml.load(files.get(path).text)[key === 'secret' ? 'jwt' : key]).toBeTruthy();
});

it('boots from a complete canonical file without touching a stray alternate file', () => {
  put(configuration.createDefaultAuthenticationConfiguration('invented'));
  put({}, root + '/system/config/auth.yaml');
  const before = structuredClone(files);
  expect(boot().jwt.secret).toBe('invented');
  expect(logger.warn).toHaveBeenCalledWith('auth.configuration.ignored-alternate', { file: 'system/config/auth.yaml' });
  expect(files).toEqual(before);
});

it('names the malformed field without exposing its contents', () => {
  put({ roles: ['sentinel'] });
  expect(boot).toThrow(/auth\.yml.*roles/);
  expect(boot).not.toThrow(/sentinel/);
});

it.each([false, true])('refuses to shadow an alternate auth.yaml file with a fresh or repaired auth.yml (%s)', canonical => {
  if (canonical) put({});
  put({ jwt: { secret: 'alternate' } }, root + '/system/config/auth.yaml');
  const before = structuredClone(files);
  expect(boot).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
  expect(files).toEqual(before);
  expect(authentication.createJwtSecret).not.toHaveBeenCalled();
});

it('boots with the exact configuration generated during first household setup', async () => {
  const setup = new HouseholdSetup({
    files: { isEmpty: () => !files.has(path), publish: household => put(household.authenticationConfiguration) },
    setupClaims: { redeem: async (_request, commit) => commit(() => {}) },
    authentication,
  });
  await setup.create({ username: 'sample', password: 'invented-example', householdName: 'Sample', displayName: 'Example',
    birthyear: 1980, timezone: 'UTC', code: 'fixture' });
  const written = files.get(path).text;
  const result = boot();
  expect(result.jwt).toEqual(yaml.load(written).jwt);
  expect(files.get(path).text).toBe(written);
  expect(authentication.createJwtSecret).toHaveBeenCalledTimes(1);
});
