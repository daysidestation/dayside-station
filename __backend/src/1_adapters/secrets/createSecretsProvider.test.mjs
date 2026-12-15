import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveInfisicalSettings, createSecretsProvider } from './createSecretsProvider.mjs';

const BASE_ENV = {
  INFISICAL_DOMAIN: 'https://secrets.example.test',
  INFISICAL_CLIENT_ID: 'cid',
  INFISICAL_PROJECT_ID: 'proj',
};

describe('resolveInfisicalSettings — client secret from a file', () => {
  let tmp;
  afterEach(() => tmp && fs.rmSync(tmp, { recursive: true, force: true }));

  it('reads INFISICAL_CLIENT_SECRET_FILE (trimmed)', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inf-secret-'));
    const file = path.join(tmp, 'client-secret');
    fs.writeFileSync(file, 'the-secret\n');
    const r = resolveInfisicalSettings({ ...BASE_ENV, INFISICAL_CLIENT_SECRET_FILE: file }, {}, { dataDir: path.join(tmp, 'data') });
    expect(r.configured).toBe(true);
    expect(r.settings.clientSecret).toBe('the-secret');
  });

  it('refuses a secret file inside the data folder', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inf-secret-'));
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(path.join(dataDir, 'system'), { recursive: true });
    const file = path.join(dataDir, 'system', 'client-secret');
    fs.writeFileSync(file, 'the-secret');
    const r = resolveInfisicalSettings({ ...BASE_ENV, INFISICAL_CLIENT_SECRET_FILE: file }, {}, { dataDir });
    expect(r.configured).toBe(false);
    expect(r.invalid).toContain('INFISICAL_CLIENT_SECRET_FILE');
  });

  it('an unreadable secret file is reported by variable name only', () => {
    const r = resolveInfisicalSettings({ ...BASE_ENV, INFISICAL_CLIENT_SECRET_FILE: '/nonexistent/x' }, {}, { dataDir: '/tmp/data' });
    expect(r.configured).toBe(false);
    expect(r.invalid).toEqual(['INFISICAL_CLIENT_SECRET_FILE']);
  });

  it('INFISICAL_CLIENT_SECRET in the environment still works', () => {
    const r = resolveInfisicalSettings({ ...BASE_ENV, INFISICAL_CLIENT_SECRET: 's' }, {}, { dataDir: '/tmp/data' });
    expect(r.configured).toBe(true);
    expect(r.settings.clientSecret).toBe('s');
  });
});

import { InfisicalSecretsProvider } from './InfisicalSecretsProvider.mjs';
import { YamlSecretsProvider } from './YamlSecretsProvider.mjs';

describe('createSecretsProvider — provider: infisical', () => {
  const env = { ...BASE_ENV, INFISICAL_CLIENT_SECRET: 'cs' };
  const fakeClient = { addSensitiveSource() {}, listFolders: async () => [], listSecrets: async () => [] };

  it('builds the Infisical provider', () => {
    const p = createSecretsProvider('/tmp/data', { secrets: { provider: 'infisical' } }, { env, client: fakeClient });
    expect(p).toBeInstanceOf(InfisicalSecretsProvider);
  });

  it('reads process.env when the caller passes no env (command-line tools)', () => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      const p = createSecretsProvider('/tmp/data', { secrets: { provider: 'infisical' } }, { client: fakeClient });
      expect(p).toBeInstanceOf(InfisicalSecretsProvider);
    } finally {
      for (const k of Object.keys(env)) if (!(k in saved)) delete process.env[k];
    }
  });

  it('fallback: yaml wires a YAML provider underneath', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-fb-'));
    try {
      fs.mkdirSync(path.join(tmp, 'household/auth'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'household/auth/plex.yml'), 'token: from-yaml\n');
      const p = createSecretsProvider(tmp, { secrets: { provider: 'infisical', infisical: { fallback: 'yaml' } } }, { env, client: fakeClient });
      await p.initialize();
      expect(p.getHouseholdAuth('default', 'plex')).toEqual({ token: 'from-yaml' });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('missing settings throw with the variable names only', () => {
    let err;
    try {
      createSecretsProvider('/tmp/data', { secrets: { provider: 'infisical' } }, { env: { INFISICAL_DOMAIN: 'https://x.test', INFISICAL_CLIENT_SECRET: 'hush-value' } });
    } catch (e) { err = e; }
    expect(err?.code).toBe('INFISICAL_NOT_CONFIGURED');
    expect(err.message).toContain('INFISICAL_CLIENT_ID');
    expect(err.message).toContain('INFISICAL_PROJECT_ID');
    expect(err.message).not.toContain('hush-value');
  });

  it('provider: yaml is still the default', () => {
    expect(createSecretsProvider('/tmp/data', {}, {})).toBeInstanceOf(YamlSecretsProvider);
  });
});

import { EncryptedYamlSecretsProvider } from './EncryptedYamlSecretsProvider.mjs';

describe('createSecretsProvider — provider: encrypted', () => {
  it('builds the encrypted provider with the configured key source', () => {
    const p = createSecretsProvider('/tmp/data', { secrets: { provider: 'encrypted', encrypted: { key: { source: 'env', var: 'K' } } } }, { env: {} });
    expect(p).toBeInstanceOf(EncryptedYamlSecretsProvider);
  });

  it('without a key source it is a config error', () => {
    expect(() => createSecretsProvider('/tmp/data', { secrets: { provider: 'encrypted' } }, {}))
      .toThrow(expect.objectContaining({ code: 'ENCRYPTED_KEY_NOT_CONFIGURED' }));
  });
});

describe('provider: infisical refuses a leftover overlay mapping (I6)', () => {
  it('throws INFISICAL_OVERLAY_CONFLICT naming the keys', () => {
    const env = { INFISICAL_DOMAIN: 'https://secrets.example.test', INFISICAL_CLIENT_ID: 'id', INFISICAL_CLIENT_SECRET: 'sec', INFISICAL_PROJECT_ID: 'p' };
    const cfg = { secrets: { provider: 'infisical', infisical: { householdAuth: { 'dayside-android': { path: '/x', secret: 'Y' }, phone: { secret: 'P' } } } } };
    let err;
    try { createSecretsProvider('/nonexistent', cfg, { env, client: {} }); } catch (e) { err = e; }
    expect(err?.code ?? err?.context?.code).toBe('INFISICAL_OVERLAY_CONFLICT');
    expect(err.message).toContain('dayside-android');
    expect(err.message).toContain('phone');
    expect(err.message).toMatch(/migrate them, then remove householdAuth/);
  });
});

describe('provider: infisical boot timeout from system config (I8)', () => {
  it('secrets.infisical.bootTimeoutMs bounds the boot', async () => {
    const env = { INFISICAL_DOMAIN: 'https://secrets.example.test', INFISICAL_CLIENT_ID: 'id', INFISICAL_CLIENT_SECRET: 'sec', INFISICAL_PROJECT_ID: 'p' };
    const client = { listFolders: () => new Promise(() => {}), addSensitiveSource: () => {} };
    const cfg = { secrets: { provider: 'infisical', infisical: { bootTimeoutMs: 30 } } };
    const provider = createSecretsProvider('/nonexistent', cfg, { env, client, setTimer: () => null });
    const started = Date.now();
    await provider.initialize();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(provider.status().lastCause).toBe('timeout');
  });
});
