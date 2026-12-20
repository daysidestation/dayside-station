import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { YamlSecretsProvider } from './YamlSecretsProvider.mjs';
import { EncryptedYamlSecretsProvider } from './EncryptedYamlSecretsProvider.mjs';
import { encryptValue, keyId } from './encryptedValues.mjs';
import { YamlAdminConfigStore } from '../persistence/yaml/YamlAdminConfigStore.mjs';
import { YamlHouseholdAuthReader } from '../persistence/yaml/YamlHouseholdAuthReader.mjs';
import { createHouseholdTokenLookup } from '#composition/modules/phoneInbox.mjs';
import { SecretsHandler } from '#system/secrets/SecretsHandler.mjs';
import { ConfigService } from '#system/config/ConfigService.mjs';

let root;
let dataDir;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'file-refresh-'));
  dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(dataDir, 'household/auth'), { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const writeYaml = (rel, obj) => {
  const full = path.join(dataDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, yaml.dump(obj));
};

/** A ConfigService over a provider, minus the on-disk config the loader would need. */
const serviceOver = provider => {
  const config = new ConfigService(
    { system: { defaultHouseholdId: 'default' }, households: { default: {} } },
    new SecretsHandler(provider),
  );
  // These legacy readers omit the household ID, as in a single-home installation.
  config.setLegacyCredentialHousehold('default');
  return config;
};

describe('a token rotated in a household file', () => {
  it('YamlSecretsProvider: readFresh and the lookup see it without a restart', async () => {
    let clock = 1_000_000;
    writeYaml('household/auth/dayside-android.yml', { phone: { token: 'old' } });
    const provider = new YamlSecretsProvider(dataDir, { now: () => clock });
    await provider.initialize();
    const configService = serviceOver(provider);
    const reader = new YamlHouseholdAuthReader({ configService });
    const lookup = createHouseholdTokenLookup({ configService, readFresh: (ref) => reader.read(ref), authRefFor: () => null });

    expect(lookup('phone')).toBe('old');
    writeYaml('household/auth/dayside-android.yml', { phone: { token: 'new' } });
    expect(lookup('phone')).toBe('old');                       // cached until a miss asks again
    expect(lookup('phone', { fresh: true })).toBe('new');      // the miss re-reads the file
    expect(lookup('phone')).toBe('new');

    writeYaml('household/auth/dayside-android.yml', { phone: { token: 'newer' } });
    expect(reader.read('dayside-android')).toEqual({ phone: { token: 'new' } }); // rate limited: 30 s per file
    clock += 31_000;
    expect(reader.read('dayside-android')).toEqual({ phone: { token: 'newer' } });
  });

  it('EncryptedYamlSecretsProvider decrypts the rotated file', async () => {
    let clock = 1;
    const key = crypto.randomBytes(32);
    const enc = (token) => {
      const rel = 'household/auth/dayside-android.yml';
      writeYaml(rel, { _encryption: { version: 1, key_id: keyId(key) }, token: encryptValue(token, key, `${rel}#token`) });
    };
    enc('old');
    const provider = new EncryptedYamlSecretsProvider(dataDir, { keyConfig: { source: 'env', var: 'K' }, env: { K: key.toString('base64') }, now: () => clock });
    await provider.initialize();
    expect(provider.getHouseholdAuth('default', 'dayside-android')).toEqual({ token: 'old' });
    enc('new');
    await expect(provider.refreshHouseholdAuth('default', 'dayside-android')).resolves.toEqual({ refreshed: true });
    expect(provider.getHouseholdAuth('default', 'dayside-android')).toEqual({ token: 'new' });
  });
});

describe('YamlAdminConfigStore.getProviderAuthLocations over a real provider', () => {
  it('counts a system service whose fields are not token-like, and a household one', async () => {
    writeYaml('system/auth/google.yml', { client_id: 'a', client_secret: 'b' });
    writeYaml('household/auth/plex.yml', { token: 't' });
    const provider = new YamlSecretsProvider(dataDir);
    await provider.initialize();
    const store = new YamlAdminConfigStore({ dataRoot: dataDir, configService: serviceOver(provider) });
    expect(store.getProviderAuthLocations('google')).toEqual({ household: false, system: true });
    expect(store.getProviderAuthLocations('plex')).toEqual({ household: true, system: false });
    expect(store.getProviderAuthLocations('nothing')).toEqual({ household: false, system: false });
  });
});
