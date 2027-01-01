// __backend/src/1_adapters/secrets/EncryptedYamlSecretsProvider.mjs

import path from 'path';
import { commitHouseholdAuthFile } from './commitHouseholdAuth.mjs';
import { ISecretsProvider } from '#system/secrets/ISecretsProvider.mjs';
import yaml from 'js-yaml';
import { fileExists, getLinkStatsIfPresent, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { loadAuthTree, authFilePath } from './authTree.mjs';
import { decryptValue, encryptDocument, isEncrypted, keyId, ENCRYPTION_META } from './encryptedValues.mjs';
import { resolveKey } from './keySources.mjs';

/**
 * The same files and paths as the YAML provider (authTree.mjs), with every
 * value encrypted (encryptedValues.mjs). Each file carries
 * `_encryption: { version: 1, key_id }` so a wrong key fails the boot naming
 * the file, instead of yielding garbage or a silent "missing". So does a file
 * that exists but cannot be read, is empty, does not parse or is not a
 * mapping. Files are written 0600 (an existing file keeps its mode).
 *
 * The key comes from `keyConfig` (keySources.mjs) and is resolved in
 * initialize(); it is held in memory only.
 */

export class EncryptedSecretsError extends Error {
  constructor(message, { code, file, field = null }) {
    super(message);
    this.name = 'EncryptedSecretsError';
    this.code = code;
    this.file = file;
    this.field = field;
  }
}

const META = ENCRYPTION_META;
const SUPPORTED_VERSION = 1;
const REFRESH_INTERVAL_MS = 30_000;

export class EncryptedYamlSecretsProvider extends ISecretsProvider {
  #dataDir;
  #keyConfig;
  #logger;
  #env;
  #execFile;
  #key = null;
  #secrets = {};
  #system = {};
  #households = {};
  #users = {};
  #now;
  #lastRefresh = new Map();

  /**
   * @param {string} dataDir
   * @param {object} opts
   * @param {object} opts.keyConfig - see keySources.mjs
   * @param {object} [opts.logger]
   * @param {object} [opts.env=process.env]
   * @param {Function} [opts.execFile] - for the command key source (tests)
   */
  constructor(dataDir, { keyConfig, logger = null, env = process.env, execFile, now = Date.now } = {}) {
    super();
    if (!dataDir) throw new Error('EncryptedYamlSecretsProvider requires dataDir');
    if (!keyConfig) throw new Error('EncryptedYamlSecretsProvider requires secrets.encrypted.key');
    this.#dataDir = dataDir;
    this.#keyConfig = keyConfig;
    this.#logger = logger;
    this.#env = env;
    this.#execFile = execFile;
    this.#now = now;
  }

  async initialize() {
    this.#key = await resolveKey(this.#keyConfig, { dataDir: this.#dataDir, env: this.#env, execFile: this.#execFile });
    const tree = loadAuthTree(this.#dataDir, { readFile: (rel) => this.#readFile(rel) });
    this.#secrets = tree.secrets;
    this.#system = tree.system;
    this.#households = tree.households;
    this.#users = tree.users;
    this.#logger?.info?.('secrets.encrypted.loaded', { files: tree.files.length, keyId: keyId(this.#key) });
  }

  #readFile(rel, { forUpdate = false } = {}) {
    const full = path.join(this.#dataDir, rel);
    if (!forUpdate && !fileExists(full)) return null;
    let text;
    try {
      text = readTextFromPath(full);
    } catch {
      throw new EncryptedSecretsError(`${rel} could not be read`, { code: 'unreadable', file: rel });
    }
    let doc;
    try {
      doc = yaml.load(text);
    } catch {
      // js-yaml messages quote the offending line: name the file only.
      throw new EncryptedSecretsError(`${rel} is not valid YAML`, { code: 'malformed', file: rel });
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) ||
        (forUpdate && Object.getPrototypeOf(doc) !== Object.prototype)) {
      throw new EncryptedSecretsError(`${rel} is empty or not a mapping`, { code: 'malformed', file: rel });
    }
    const meta = doc[META];
    if (meta && meta.version !== SUPPORTED_VERSION) {
      throw new EncryptedSecretsError(`${rel} has unsupported _encryption.version`, { code: 'unsupported_version', file: rel });
    }
    if (meta && meta.key_id !== keyId(this.#key)) {
      throw new EncryptedSecretsError(`${rel} was encrypted with a different key`, { code: 'key_mismatch', file: rel });
    }
    const out = {};
    for (const [field, value] of Object.entries(doc)) {
      if (field === META) continue;
      if (isEncrypted(value)) {
        try {
          out[field] = decryptValue(value, this.#key, `${rel}#${field}`);
        } catch (err) {
          throw new EncryptedSecretsError(`${rel} field "${field}" could not be decrypted (${err.code})`, { code: err.code, file: rel, field });
        }
      } else {
        out[field] = value;
        this.#logger?.warn?.('secrets.plaintext_value', { file: rel, field });
      }
    }
    return out;
  }

  #writeFile(rel, update) {
    if (!this.#key) throw new Error('EncryptedYamlSecretsProvider not initialized');
    const file = path.join(this.#dataDir, rel);
    try {
      // Discovery accepts either suffix. Never shadow an existing service
      // or atomically rename over a link. Only ENOENT means a new file.
      const entry = getLinkStatsIfPresent(file);
      if ((entry && !entry.isFile()) || getLinkStatsIfPresent(file.replace(/\.yml$/, '.yaml'))) {
        throw Object.assign(new Error('Conflicting YAML path'), { code: 'YAML_CONFLICT' });
      }
      const current = entry ? this.#readFile(rel, { forUpdate: true }) : {};
      const fields = update(current);
      if (!fields || Object.getPrototypeOf(fields) !== Object.prototype) {
        throw Object.assign(new Error('Expected a mapping'), { code: 'malformed' });
      }
      const doc = encryptDocument(rel, fields, this.#key);
      // Match the JSON representation of nested values on reload. A caller
      // cannot publish a field the document omitted or reserved for metadata.
      const saved = JSON.parse(JSON.stringify(fields));
      if (Object.keys(fields).some(name => name === META || !Object.hasOwn(doc, name) || !Object.hasOwn(saved, name))) {
        throw Object.assign(new Error('Unstored field'), { code: 'malformed' });
      }
      saveYamlToPathAtomic(file, doc, { lineWidth: -1, preserveMode: true, newFileMode: 0o600 });
      return saved;
    } catch (error) {
      // Filesystem and serialization errors may contain document values.
      throw new EncryptedSecretsError(
        'Cannot update ' + rel + '. Restore one regular, readable mapping at the canonical .yml path, check storage and retry.',
        { code: error?.code ?? 'write_failed', file: rel });
    }
  }

  // ─── Reads ──────────────────────────────────────────

  getSecret(key) { return this.#secrets[key] ?? null; }
  getSystemAuth(platform, key) { return this.#system[platform]?.[key] ?? null; }
  getSystemAuthService(platform) {
    const map = this.#system[platform];
    return map && typeof map === 'object' ? { ...map } : null;
  }

  /**
   * Re-read and decrypt one household file now (a token rotated on disk).
   * Synchronous, so the next getHouseholdAuth sees it; at most once per 30 s per file.
   * @returns {Promise<{refreshed: boolean, reason?: string}>}
   */
  refreshHouseholdAuth(householdId, service) {
    const rel = authFilePath('household', { householdId, service });
    const at = this.#now();
    const last = this.#lastRefresh.get(rel);
    if (last !== undefined && at - last < REFRESH_INTERVAL_MS) {
      return Promise.resolve({ refreshed: false, reason: 'rate_limited' });
    }
    this.#lastRefresh.set(rel, at);
    let value;
    try { value = this.#readFile(rel); } catch { return Promise.resolve({ refreshed: false, reason: 'unreadable' }); }
    if (!value) return Promise.resolve({ refreshed: false, reason: 'unreadable' });
    (this.#households[householdId] ??= {})[service] = value;
    return Promise.resolve({ refreshed: true });
  }

  getUserAuth(username, service) { return this.#users[username]?.[service] ?? null; }

  /**
   * Re-read and decrypt one user file now (a CLI refreshed the token, or it
   * was edited). A deleted file reads as null; one that fails to read or
   * decrypt keeps memory and is logged.
   * @returns {Promise<object|null>} a copy
   */
  async readUserAuthFresh(username, service) {
    const rel = authFilePath('user', { username, service });
    if (!fileExists(path.join(this.#dataDir, rel))) {
      if (this.#users[username]) delete this.#users[username][service];
      return null;
    }
    try {
      const value = this.#readFile(rel);
      if (value) (this.#users[username] ??= {})[service] = value;
    } catch (err) {
      this.#logger?.warn?.('secrets.encrypted.reread_failed', { file: rel, code: err?.code ?? 'unknown' });
      if (service === 'otp') return null;
    }
    const current = this.getUserAuth(username, service);
    return current ? structuredClone(current) : null;
  }
  getHouseholdAuth(householdId, service) { return this.#households[householdId]?.[service] ?? null; }

  // ─── Writes (file first, then memory: a failed write leaves memory as on disk) ──

  setSecret(key, value) {
    this.#secrets = this.#writeFile(authFilePath('secrets'), current => ({ ...current, [key]: value }));
  }

  setSystemAuth(platform, key, value) {
    const rel = authFilePath('system', { service: platform });
    this.#system[platform] = this.#writeFile(rel, current => ({ ...current, [key]: value }));
  }

  setUserAuth(username, service, value) {
    const saved = this.#writeFile(authFilePath('user', { username, service }), () => value);
    (this.#users[username] ??= {})[service] = saved;
  }

  commitHouseholdAuth(householdId, service, expected, value) {
    return commitHouseholdAuthFile({
      dataDir: this.#dataDir, householdId, service, expected,
      read: rel => this.#readFile(rel), cached: key => this.getHouseholdAuth(householdId, key),
      encode: rel => value === null ? null : encryptDocument(rel, value, this.#key),
      publish: () => {
        const entries = this.#households[householdId] ??= {};
        if (value === null) delete entries[service];
        else entries[service] = value;
      },
    });
  }

  setHouseholdAuth(householdId, service, value) {
    const saved = this.#writeFile(authFilePath('household', { householdId, service }), () => value);
    (this.#households[householdId] ??= {})[service] = saved;
  }
}

export default EncryptedYamlSecretsProvider;
