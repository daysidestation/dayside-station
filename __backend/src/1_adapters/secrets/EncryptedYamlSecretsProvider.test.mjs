import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { resolveKey, KeySourceError } from './keySources.mjs';
import { EncryptedYamlSecretsProvider } from './EncryptedYamlSecretsProvider.mjs';
import { encryptValue, keyId } from './encryptedValues.mjs';

const KEY = crypto.randomBytes(32);
const KEY_B64 = KEY.toString('base64');
const LEAK = 'plaintext-token-should-not-be-on-disk';

let root;
let dataDir;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-secrets-'));
  dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function write(rel, obj) {
  const full = path.join(dataDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, yaml.dump(obj));
}

function encryptedFile(rel, fields, key = KEY) {
  const out = { _encryption: { version: 1, key_id: keyId(key) } };
  for (const [f, v] of Object.entries(fields)) out[f] = encryptValue(v, key, `${rel}#${f}`);
  write(rel, out);
}

function makeLogger() {
  const calls = [];
  const logger = {};
  for (const level of ['debug', 'info', 'warn', 'error']) logger[level] = vi.fn((event, data) => calls.push({ level, event, data }));
  return { logger, calls };
}

describe('resolveKey', () => {
  it('env source accepts base64 and hex', async () => {
    expect(await resolveKey({ source: 'env', var: 'K' }, { dataDir, env: { K: KEY_B64 } })).toEqual(KEY);
    expect(await resolveKey({ source: 'env', var: 'K' }, { dataDir, env: { K: KEY.toString('hex') } })).toEqual(KEY);
  });

  it('file source reads a key outside the data folder', async () => {
    const f = path.join(root, 'secrets.key');
    fs.writeFileSync(f, `${KEY_B64}\n`);
    expect(await resolveKey({ source: 'file', path: f }, { dataDir })).toEqual(KEY);
  });

  it('file source refuses a key inside the data folder', async () => {
    const f = path.join(dataDir, 'system', 'secrets.key');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, KEY_B64);
    await expect(resolveKey({ source: 'file', path: f }, { dataDir })).rejects.toMatchObject({ code: 'inside_data_dir' });
  });

  it('command source runs without a shell and trims stdout', async () => {
    const execFile = vi.fn(async () => ({ stdout: `${KEY_B64}\n` }));
    const key = await resolveKey({ source: 'command', command: ['op', 'read', 'op://Vault/item/key'] }, { dataDir, execFile });
    expect(key).toEqual(KEY);
    expect(execFile).toHaveBeenCalledWith('op', ['read', 'op://Vault/item/key'], expect.objectContaining({ timeout: 10000, shell: false }));
  });

  it('a 31-byte key is rejected without echoing it', async () => {
    const short = crypto.randomBytes(31).toString('base64');
    const err = await resolveKey({ source: 'env', var: 'K' }, { dataDir, env: { K: short } }).catch((e) => e);
    expect(err).toBeInstanceOf(KeySourceError);
    expect(err.code).toBe('bad_length');
    expect(err.message).not.toContain(short);
  });

  it('a missing env var and a failing command are named by source only', async () => {
    await expect(resolveKey({ source: 'env', var: 'NOPE' }, { dataDir, env: {} })).rejects.toMatchObject({ code: 'missing' });
    const execFile = vi.fn(async () => { throw Object.assign(new Error(`stderr ${KEY_B64}`), { code: 1 }); });
    const err = await resolveKey({ source: 'command', command: ['op', 'read', 'x'] }, { dataDir, execFile }).catch((e) => e);
    expect(err.code).toBe('command_failed');
    expect(err.message).not.toContain(KEY_B64);
  });

  it('an unknown source is a config error', async () => {
    await expect(resolveKey({ source: 'magic' }, { dataDir })).rejects.toMatchObject({ code: 'unknown_source' });
  });
});

describe('EncryptedYamlSecretsProvider', () => {
  const keyConfig = { source: 'env', var: 'K' };
  const env = { K: KEY_B64 };

  it('reads every scope from encrypted files', async () => {
    encryptedFile('system/secrets.yml', { FLAT: 'f1' });
    encryptedFile('system/auth/openai.yml', { api_key: 'sk' });
    encryptedFile('household/auth/plex.yml', { token: 't', port: 32400 });
    encryptedFile('users/alice/auth/strava.yml', { refresh: 'r', meta: { a: [1] } });
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    expect(p.getSecret('FLAT')).toBe('f1');
    expect(p.getSystemAuth('openai', 'api_key')).toBe('sk');
    expect(p.getHouseholdAuth('default', 'plex')).toEqual({ token: 't', port: 32400 });
    expect(p.getUserAuth('alice', 'strava')).toEqual({ refresh: 'r', meta: { a: [1] } });
  });

  it('a write is encrypted on disk and survives a reload', async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    p.setUserAuth('alice', 'strava', { refresh: LEAK, expires_at: 5 });
    p.setHouseholdAuth('default', 'plex', { token: LEAK });
    p.setSystemAuth('openai', 'api_key', LEAK);
    p.setSecret('FLAT', LEAK);
    for (const rel of ['users/alice/auth/strava.yml', 'household/auth/plex.yml', 'system/auth/openai.yml', 'system/secrets.yml']) {
      const text = fs.readFileSync(path.join(dataDir, rel), 'utf8');
      expect(text).not.toContain(LEAK);
      expect(text).toContain('ENC[AES256_GCM');
    }
    const again = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await again.initialize();
    expect(again.getUserAuth('alice', 'strava')).toEqual({ refresh: LEAK, expires_at: 5 });
    expect(again.getSecret('FLAT')).toBe(LEAK);
  });

  it('a wrong key fails the boot with key_mismatch and the file path', async () => {
    encryptedFile('household/auth/plex.yml', { token: 't' });
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env: { K: crypto.randomBytes(32).toString('base64') } });
    await expect(p.initialize()).rejects.toMatchObject({ code: 'key_mismatch', file: 'household/auth/plex.yml' });
  });

  it('a tampered value fails with auth_failed, path and field only', async () => {
    encryptedFile('household/auth/plex.yml', { token: 't' });
    const full = path.join(dataDir, 'household/auth/plex.yml');
    const doc = yaml.load(fs.readFileSync(full, 'utf8'));
    doc.other = doc.token; // moved to another field
    fs.writeFileSync(full, yaml.dump(doc));
    const err = await new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env }).initialize().catch((e) => e);
    expect(err).toMatchObject({ code: 'auth_failed', file: 'household/auth/plex.yml', field: 'other' });
  });

  it('a plain value is served but logged by file and field', async () => {
    write('household/auth/plex.yml', { token: 'plain' });
    const { logger, calls } = makeLogger();
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env, logger });
    await p.initialize();
    expect(p.getHouseholdAuth('default', 'plex')).toEqual({ token: 'plain' });
    expect(calls.find((c) => c.event === 'secrets.plaintext_value')?.data).toEqual({ file: 'household/auth/plex.yml', field: 'token' });
    expect(JSON.stringify(calls)).not.toContain('plain"');
  });

  it('writes are refused before initialize', () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    expect(() => p.setUserAuth('alice', 'strava', {})).toThrow(/not initialized/);
  });

  it('updates the latest file without dropping newer fields or reviving removed keys', async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    p.setSecret('removed', 'old');
    p.setSystemAuth('sample', 'removed', 'old');
    const latest = { keep: 'newer', extra: { active: false } };
    encryptedFile('system/secrets.yml', latest);
    encryptedFile('system/auth/sample.yml', latest);
    const existing = path.join(dataDir, 'system/auth/sample.yml');
    fs.chmodSync(existing, 0o640);
    p.setSecret('added', 'new');
    p.setSystemAuth('sample', 'added', 'new');
    expect(fs.statSync(existing).mode & 0o777).toBe(0o640);
    for (const reload of [false, true]) {
      if (reload) await p.initialize();
      expect(p.getSecret('removed')).toBeNull();
      expect(p.getSecret('keep')).toBe('newer');
      expect(p.getSecret('added')).toBe('new');
      expect(p.getSystemAuthService('sample')).toEqual({ ...latest, added: 'new' });
    }
  });

  it('keeps damaged documents byte for byte until an explicit restore and retry', async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    for (const [rel, save] of [
      ['system/secrets.yml', () => p.setSecret('label', 'next')],
      ['system/auth/sample.yml', () => p.setSystemAuth('sample', 'label', 'next')],
      ['household/auth/sample.yml', () => p.setHouseholdAuth('default', 'sample', { label: 'next' })],
      ['users/alice/auth/sample.yml', () => p.setUserAuth('alice', 'sample', { label: 'next' })],
    ]) {
      const file = path.join(dataDir, rel);
      save();
      const saved = fs.readFileSync(file);
      for (const raw of ['label: [' + LEAK, '', '- row', '2026-01-02']) {
        fs.writeFileSync(file, raw);
        expect(save).toThrow(expect.objectContaining({ code: 'malformed', message: expect.not.stringContaining(LEAK) }));
        expect(fs.readFileSync(file, 'utf8')).toBe(raw);
      }
      fs.writeFileSync(file, saved);
      save();
    }
    await p.initialize();
    expect(p.getUserAuth('alice', 'sample')).toEqual({ label: 'next' });
  });

  it('refuses to shadow alternate spellings or replace linked files', async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    const canonical = path.join(dataDir, 'system/auth/sample.yml');
    const legacy = path.join(dataDir, 'system/auth/sample.yaml');
    const save = () => p.setSystemAuth('sample', 'label', 'next');
    encryptedFile('system/auth/sample.yaml', { label: 'original' });
    const original = fs.readFileSync(legacy);
    expect(save).toThrow(/canonical/);
    expect(fs.existsSync(canonical)).toBe(false);
    encryptedFile('system/auth/sample.yml', { label: 'different' });
    const before = fs.readFileSync(canonical);
    expect(save).toThrow(/canonical/);
    expect(fs.readFileSync(canonical)).toEqual(before);
    expect(fs.readFileSync(legacy)).toEqual(original);
    fs.renameSync(legacy, legacy + '.saved');
    fs.renameSync(canonical, canonical + '.saved');
    fs.symlinkSync(canonical + '.saved', canonical);
    expect(save).toThrow(/canonical/);
    expect(fs.lstatSync(canonical).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(canonical)).toEqual(before);
  });

  it('keeps prior bytes and memory on an I/O failure and publishes a detached snapshot on retry', async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    const file = path.join(dataDir, 'users/alice/auth/sample.yml');
    const save = value => p.setUserAuth('alice', 'sample', value);
    const read = () => p.getUserAuth('alice', 'sample');
    save({ label: 'prior' });
    const before = fs.readFileSync(file);
    for (const method of ['lstatSync', 'readFileSync', 'renameSync']) {
      const failure = vi.spyOn(fs, method).mockImplementationOnce(() => {
        throw Object.assign(new Error(LEAK), { code: 'EIO' });
      });
      try {
        expect(() => save({ label: 'failed' })).toThrow(expect.objectContaining({ message: expect.not.stringContaining(LEAK) }));
      } finally { failure.mockRestore(); }
      expect(fs.readFileSync(file)).toEqual(before);
      expect(read()).toEqual({ label: 'prior' });
    }
    for (const invalid of [null, ['not a mapping']]) expect(() => save(invalid)).toThrow();
    const next = { nested: { label: 'saved' } };
    save(next);
    next.nested.label = 'later';
    expect(read()).toEqual({ nested: { label: 'saved' } });
    await p.initialize();
    expect(read()).toEqual({ nested: { label: 'saved' } });
  });

  it('refuses omitted top-level fields and shows the same nested values before and after reload', async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig, env });
    await p.initialize();
    const save = value => p.setHouseholdAuth('default', 'sample', value);
    const read = () => p.getHouseholdAuth('default', 'sample');
    save({ label: 'prior' });
    const file = path.join(dataDir, 'household/auth/sample.yml');
    const prior = fs.readFileSync(file);
    for (const input of [{ label: undefined }, { _encryption: 'placeholder' }]) {
      expect(() => save(input)).toThrow();
      expect(fs.readFileSync(file)).toEqual(prior);
      expect(read()).toEqual({ label: 'prior' });
    }
    save({ details: { name: 'stored', optional: undefined } });
    expect(read()).toStrictEqual({ details: { name: 'stored' } });
    await p.initialize();
    expect(read()).toStrictEqual({ details: { name: 'stored' } });
  });
});

describe('a file that no longer parses fails the boot (I5, M8)', () => {
  const boot = () => new EncryptedYamlSecretsProvider(dataDir, { keyConfig: { source: 'env', var: 'K' }, env: { K: KEY_B64 } }).initialize();
  const rawWrite = (rel, text) => {
    const full = path.join(dataDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };

  it('truncated_yaml_is_malformed_naming_the_file_only', async () => {
    rawWrite('household/auth/plex.yml', `token: "${LEAK}\n  - [unclosed`);
    const err = await boot().catch((e) => e);
    expect(err).toMatchObject({ name: 'EncryptedSecretsError', code: 'malformed', file: 'household/auth/plex.yml' });
    expect(err.message).not.toContain(LEAK);
  });

  it('zero_byte_file_is_malformed', async () => {
    rawWrite('users/alice/auth/strava.yml', '');
    await expect(boot()).rejects.toMatchObject({ code: 'malformed', file: 'users/alice/auth/strava.yml' });
  });

  it('a_file_that_is_not_a_mapping_is_malformed', async () => {
    rawWrite('household/auth/plex.yml', '- a\n- b\n');
    await expect(boot()).rejects.toMatchObject({ code: 'malformed', file: 'household/auth/plex.yml' });
    rawWrite('household/auth/plex.yml', 'just a string\n');
    await expect(boot()).rejects.toMatchObject({ code: 'malformed' });
  });

  it('an_unreadable_file_fails_the_boot', async () => {
    if (process.getuid?.() === 0) return; // root reads anything
    encryptedFile('household/auth/plex.yml', { token: 't' });
    fs.chmodSync(path.join(dataDir, 'household/auth/plex.yml'), 0o000);
    await expect(boot()).rejects.toMatchObject({ code: 'unreadable', file: 'household/auth/plex.yml' });
  });

  it('an_unknown_encryption_version_is_refused', async () => {
    const rel = 'household/auth/plex.yml';
    write(rel, { _encryption: { version: 2, key_id: keyId(KEY) }, token: encryptValue('t', KEY, `${rel}#token`) });
    await expect(boot()).rejects.toMatchObject({ code: 'unsupported_version', file: rel });
  });
});

describe('file modes (M4)', () => {
  const make = async () => {
    const p = new EncryptedYamlSecretsProvider(dataDir, { keyConfig: { source: 'env', var: 'K' }, env: { K: KEY_B64 } });
    await p.initialize();
    return p;
  };
  const mode = (rel) => fs.statSync(path.join(dataDir, rel)).mode & 0o777;

  it('a write keeps a 0600 file at 0600', async () => {
    encryptedFile('users/alice/auth/strava.yml', { refresh: 'r' });
    fs.chmodSync(path.join(dataDir, 'users/alice/auth/strava.yml'), 0o600);
    const p = await make();
    p.setUserAuth('alice', 'strava', { refresh: 'r2' });
    expect(mode('users/alice/auth/strava.yml')).toBe(0o600);
  });

  it('a new file is created 0600', async () => {
    const p = await make();
    p.setUserAuth('bob', 'strava', { refresh: 'r' });
    expect(mode('users/bob/auth/strava.yml')).toBe(0o600);
  });
});
