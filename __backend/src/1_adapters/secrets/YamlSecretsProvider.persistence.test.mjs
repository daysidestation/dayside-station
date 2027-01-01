import { beforeEach, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { SecretsHandler } from '#system/secrets/SecretsHandler.mjs';
import { YamlAuthDatastore } from '../harvester/YamlAuthDatastore.mjs';
import { YamlSecretsProvider } from './YamlSecretsProvider.mjs';

// All four setters share the synchronous FileIO boundary. Model only synthetic
// YAML documents and directory listings. Nothing can read a real data tree.
const files = new Map();
const links = new Set();
const modes = new Map();
const faults = {};
const root = 'memory';
const globalFile = 'memory/system/secrets.yml';
const system = 'memory/system/auth/sample.yml';
const user = 'memory/users/reader/auth/sample.yml';
const household = 'memory/household/auth/sample.yml';
const problem = code => Object.assign(new Error('private fixture content'), { code });
const exists = path => files.has(path) || [...files.keys()].some(name => name.startsWith(path + '/'));
const strict = path => {
  if (faults.probe === path) throw problem('EIO');
  if (links.has(path) && !files.has(path)) throw problem('YAML_DANGLING_LINK');
  return files.has(path);
};
vi.mock('#system/utils/FileIO.mjs', () => ({
  fileExists: path => faults.probe !== path && exists(path),
  getStats: path => ({ isDirectory: () => exists(path) && !files.has(path) }),
  listEntries: path => [...new Set([...files.keys()].filter(name => name.startsWith(path + '/'))
    .map(name => name.slice(path.length + 1).split('/')[0]))],
  loadYamlFromPath: path => {
    try { return faults.read === path ? null : yaml.load(files.get(path)); }
    catch { return null; }
  },
  strictYamlExists: path => strict(path),
  getLinkStatsIfPresent: path => files.has(path) || links.has(path)
    ? { isSymbolicLink: () => links.has(path) } : null,
  loadYamlForUpdate: (path, valid) => {
    if (!strict(path)) return { found: false, file: null };
    if (faults.read === path) throw problem('EIO');
    let value;
    try { value = yaml.load(files.get(path)); }
    catch { throw problem('YAML_MALFORMED'); }
    if (!valid(value)) throw problem('YAML_WRONG_SHAPE');
    return { found: true, file: path, value };
  },
  saveYamlToPath: (path, value, options = {}) => {
    if (faults.write === path) throw problem('ENOSPC');
    modes.set(path, options.fileMode ?? modes.get(path) ?? options.newFileMode ?? 0o644);
    links.delete(path);
    files.set(path, yaml.dump(value));
  },
}));

beforeEach(() => {
  files.clear();
  links.clear();
  modes.clear();
  for (const key of Object.keys(faults)) delete faults[key];
});

it('updates fresh maps in place and keeps legacy service extensions across reload', async () => {
  const longPath = system.replace('.yml', '.yaml');
  files.set(globalFile, 'keep: old\n');
  files.set(longPath, 'keep: old\n');
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  for (const path of [globalFile, longPath]) files.set(path, 'keep: newer\nextra: { flag: false }\n');
  provider.setSecret('sample', 'updated');
  provider.setSystemAuth('sample', 'sample', 'updated');
  expect(files.has(system)).toBe(false);
  for (const path of [globalFile, longPath]) {
    expect(yaml.load(files.get(path))).toEqual({ keep: 'newer', extra: { flag: false }, sample: 'updated' });
  }
  expect(provider.getSecret('keep')).toBe('newer');
  await provider.initialize();
  expect(provider.getSystemAuth('sample', 'sample')).toBe('updated');
});

it('refuses unreadable or malformed documents before any setter can replace them', async () => {
  for (const raw of ['broken: [', '', 'null', '- unexpected', 'true', '2026-01-02', 'keep: original']) {
    for (const path of [globalFile, system, user, household]) files.set(path, raw);
    const provider = new YamlSecretsProvider(root);
    await provider.initialize();
    const before = new Map(files);
    for (const [path, write] of [
      [globalFile, () => provider.setSecret('key', 'next')],
      [system, () => provider.setSystemAuth('sample', 'key', 'next')],
      [user, () => provider.setUserAuth('reader', 'sample', { key: 'next' })],
      [household, () => provider.setHouseholdAuth('default', 'sample', { key: 'next' })],
    ]) {
      if (raw.startsWith('keep:')) faults.read = path;
      expect(write).toThrow();
      expect(files).toEqual(before);
    }
  }
});

it('does not publish failed saves or carry failed keys into a retry', async () => {
  for (const path of [globalFile, system, user, household]) files.set(path, 'key: old\n');
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  const before = new Map(files);
  for (const [path, write] of [
    [globalFile, () => provider.setSecret('key', 'failed')],
    [system, () => provider.setSystemAuth('sample', 'key', 'failed')],
    [user, () => provider.setUserAuth('reader', 'sample', { key: 'failed' })],
    [household, () => provider.setHouseholdAuth('default', 'sample', { key: 'failed' })],
  ]) {
    faults.write = path;
    expect(write).toThrow(expect.objectContaining({ code: 'ENOSPC' }));
    expect(files).toEqual(before);
  }
  expect(provider.getSecret('key')).toBe('old');
  expect(provider.getSystemAuth('sample', 'key')).toBe('old');
  expect(provider.getUserAuth('reader', 'sample')).toEqual({ key: 'old' });
  expect(provider.getHouseholdAuth('default', 'sample')).toEqual({ key: 'old' });
  delete faults.write;
  provider.setSecret('extra', 'retry');
  provider.setSystemAuth('sample', 'extra', 'retry');
  provider.setUserAuth('reader', 'sample', { replacement: 'user' });
  provider.setHouseholdAuth('default', 'sample', { replacement: 'home' });
  await provider.initialize();
  for (const path of [globalFile, system]) expect(yaml.load(files.get(path))).toEqual({ key: 'old', extra: 'retry' });
  expect(provider.getUserAuth('reader', 'sample')).toEqual({ replacement: 'user' });
  expect(provider.getHouseholdAuth('default', 'sample')).toEqual({ replacement: 'home' });
});

it('creates absent documents and refuses competing service extensions', async () => {
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  provider.setSecret('key', 'value');
  provider.setSystemAuth('sample', 'key', 'value');
  provider.setUserAuth('reader', 'sample', { key: 'value' });
  provider.setHouseholdAuth('default', 'sample', { key: 'value' });
  expect([...files.keys()]).toEqual([globalFile, system, user, household]);
  files.set(user.replace('.yml', '.yaml'), 'key: other\n');
  const before = new Map(files);
  expect(() => provider.setUserAuth('reader', 'sample', { key: 'next' })).toThrow();
  expect(files).toEqual(before);
});

it('retains a cached service through read failures and rechecks the original path on retry', async () => {
  const long = household.replace('.yml', '.yaml');
  files.set(long, 'field: earlier\n');
  files.set(user, 'field: earlier\n');
  let clock = 1;
  const provider = new YamlSecretsProvider(root, { now: () => clock });
  await provider.initialize();
  faults.probe = user;
  faults.read = long;
  expect(await provider.readUserAuthFresh('reader', 'sample')).toEqual({ field: 'earlier' });
  expect(await provider.refreshHouseholdAuth('default', 'sample')).toEqual({ refreshed: false, reason: 'unreadable' });
  expect(provider.getHouseholdAuth('default', 'sample')).toEqual({ field: 'earlier' });
  expect(() => provider.setUserAuth('reader', 'sample', {})).toThrow(expect.objectContaining({ code: 'EIO' }));
  expect(() => provider.setHouseholdAuth('default', 'sample', {})).toThrow(expect.objectContaining({ code: 'EIO' }));
  expect(files.has(household)).toBe(false);
  delete faults.read;
  delete faults.probe;
  clock += 31_000;
  files.set(long, 'field: later\n');
  expect(await provider.refreshHouseholdAuth('default', 'sample')).toEqual({ refreshed: true });
  expect(provider.getHouseholdAuth('default', 'sample')).toEqual({ field: 'later' });
  provider.setHouseholdAuth('default', 'sample', { field: 'saved' });
  expect(files.has(household)).toBe(false);
  expect(yaml.load(files.get(long))).toEqual({ field: 'saved' });
  files.delete(user);
  expect(await provider.readUserAuthFresh('reader', 'sample')).toBeNull();
  expect(provider.getUserAuth('reader', 'sample')).toBeNull();
});

it('keeps fresh personal OTP reads canonical and never falls back to stale data', async () => {
  const canonical = user.replace('sample.yml', 'otp.yml');
  files.set(canonical, 'credentials: []\n');
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  faults.read = canonical;
  expect(await provider.readUserAuthFresh('reader', 'otp')).toBeNull();
  delete faults.read;
  files.delete(canonical);
  files.set(canonical.replace('.yml', '.yaml'), 'credentials: []\n');
  expect(await provider.readUserAuthFresh('reader', 'otp')).toBeNull();
});

it('reports the storage code without forwarding document contents or publishing a proposed value', async () => {
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  faults.write = user;
  const save = () => provider.setUserAuth('reader', 'sample', { key: 'unpublished' });
  expect(save).toThrow(expect.objectContaining({ code: 'ENOSPC', message: expect.not.stringContaining('private fixture content') }));
  expect(provider.getUserAuth('reader', 'sample')).toBeNull();
  expect(files.has(user)).toBe(false);
  delete faults.write;
  const document = { key: 'saved' };
  provider.setUserAuth('reader', 'sample', document);
  document.key = 'changed outside';
  expect(provider.getUserAuth('reader', 'sample')).toEqual({ key: 'saved' });
});

it('rejects undefined key updates that would disappear during YAML serialization', async () => {
  files.set(globalFile, 'key: existing\n');
  files.set(system, 'key: existing\n');
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  const before = new Map(files);
  expect(() => provider.setSecret('key', undefined)).toThrow();
  expect(() => provider.setSystemAuth('sample', 'key', undefined)).toThrow();
  expect(files).toEqual(before);
  expect(provider.getSecret('key')).toBe('existing');
  expect(provider.getSystemAuth('sample', 'key')).toBe('existing');
});

it('leaves live and dangling file links in place without publishing a replacement', async () => {
  const long = user.replace('.yml', '.yaml');
  files.set(long, 'label: original\n');
  links.add(long);
  links.add(household);
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  expect(await provider.readUserAuthFresh('reader', 'sample')).toEqual({ label: 'original' });
  expect(() => provider.setUserAuth('reader', 'sample', { label: 'replacement' }))
    .toThrow(expect.objectContaining({ code: 'YAML_LINK' }));
  expect(() => provider.setHouseholdAuth('default', 'sample', { label: 'new' }))
    .toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
  expect(links).toEqual(new Set([long, household]));
  expect([...files]).toEqual([[long, 'label: original\n']]);
  expect(provider.getUserAuth('reader', 'sample')).toEqual({ label: 'original' });
  expect(provider.getHouseholdAuth('default', 'sample')).toBeNull();
});

it('requests private new files without overriding the mode of an existing document', async () => {
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  provider.setSecret('label', 'sample');
  provider.setSystemAuth('sample', 'label', 'sample');
  provider.setUserAuth('reader', 'sample', { label: 'sample' });
  provider.setHouseholdAuth('default', 'sample', { label: 'sample' });
  for (const path of [globalFile, system, user, household]) expect(modes.get(path)).toBe(0o600);
  modes.set(user, 0o640);
  provider.setUserAuth('reader', 'sample', { label: 'changed' });
  expect(modes.get(user)).toBe(0o640);
});

it('publishes the same optional fields and array values that a fresh harvester reader sees', async () => {
  const provider = new YamlSecretsProvider(root);
  await provider.initialize();
  const config = new ConfigService({}, new SecretsHandler(provider));
  const store = new YamlAuthDatastore({
    logger: {},
    io: {
      userLoadAuth: (name, service) => config.getUserAuthFresh(service, name),
      userSaveAuth: (name, service, value) => config.setUserAuth(service, value, name),
    },
  });
  const supplied = { label: 'first', expires_at: undefined, nested: { optional: undefined, list: [false, undefined] } };
  await store.save('reader', 'sample', supplied);
  const saved = yaml.load(files.get(user));
  expect(saved).toStrictEqual({ label: 'first', nested: { list: [false, null] } });
  expect(config.getUserAuth('sample', 'reader')).toStrictEqual(saved);
  expect(await store.load('reader', 'sample')).toStrictEqual(saved);
  faults.write = user;
  await expect(store.save('reader', 'sample', { label: 'second' })).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(config.getUserAuth('sample', 'reader')).toStrictEqual(saved);
  expect(yaml.load(files.get(user))).toStrictEqual(saved);
});
