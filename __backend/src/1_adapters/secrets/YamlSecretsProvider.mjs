// __backend/src/1_adapters/secrets/YamlSecretsProvider.mjs

import path from 'path';
import { commitHouseholdAuthFile } from './commitHouseholdAuth.mjs';
import { ISecretsProvider } from '#system/secrets/ISecretsProvider.mjs';
import { fileExists, loadYamlFromPath, saveYamlToPath } from '#system/utils/FileIO.mjs';
import { loadAuthTree, authFilePath } from './authTree.mjs';

const REFRESH_INTERVAL_MS = 30_000;

/**
 * Plain-text YAML secrets provider (layout: see authTree.mjs).
 *
 * Every value sits on disk unencrypted at a path the public repo documents,
 * so initialize() logs `secrets.plaintext` naming each file it loaded. The
 * encrypted and Infisical providers are the recommended choices.
 */
export class YamlSecretsProvider extends ISecretsProvider {
  #dataDir;
  #logger;
  #secrets = {};
  #systemAuth = {};
  #userAuth = {};
  #householdAuth = {};
  #now;
  #lastRefresh = new Map();

  /**
   * @param {string} dataDir - Path to data directory
   * @param {object} [opts]
   * @param {object} [opts.logger]
   */
  constructor(dataDir, { logger = null, now = Date.now } = {}) {
    super();
    if (!dataDir) {
      throw new Error('YamlSecretsProvider requires dataDir');
    }
    this.#dataDir = dataDir;
    this.#logger = logger;
    this.#now = now;
  }

  async initialize() {
    const tree = loadAuthTree(this.#dataDir, { readFile: rel => {
      const value = this.#loadYaml(rel);
      // An unreadable assignment file must not silently restore prior owners.
      return /\/auth\/otp-assignments\.ya?ml$/.test(rel) ? value || {} : value;
    } });
    this.#secrets = tree.secrets;
    this.#systemAuth = tree.system;
    this.#householdAuth = tree.households;
    this.#userAuth = tree.users;
    if (tree.files.length > 0) {
      this.#logger?.warn?.('secrets.plaintext', { count: tree.files.length, files: tree.files });
    }
  }

  #loadYaml(relativePath) {
    const filePath = path.join(this.#dataDir, relativePath);
    if (!fileExists(filePath)) return null;
    try {
      return loadYamlFromPath(filePath) ?? null;
    } catch (err) {
      // js-yaml messages quote the offending line; keep only the position.
      const line = Number.isInteger(err?.mark?.line) ? ` at line ${err.mark.line + 1}` : '';
      console.error(`Failed to parse ${relativePath}${line}`);
      return null;
    }
  }

  #writeYaml(relativePath, data) {
    const filePath = path.join(this.#dataDir, relativePath);
    try {
      saveYamlToPath(filePath, data, { lineWidth: -1 });
    } catch (err) {
      console.error(`Failed to write ${relativePath}: ${err.message}`);
      throw err;  // Re-throw so callers know write failed
    }
  }

  // ─── Public: Reads ──────────────────────────────────

  getSecret(key) {
    return this.#secrets[key] ?? null;
  }

  getSystemAuth(platform, key) {
    return this.#systemAuth[platform]?.[key] ?? null;
  }

  getSystemAuthService(platform) {
    const map = this.#systemAuth[platform];
    return map && typeof map === 'object' ? { ...map } : null;
  }

  /**
   * Re-read one household file now (a token rotated on disk). Synchronous, so the
   * next getHouseholdAuth sees it; at most once per 30 s per file.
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
    const value = this.#loadYaml(rel);
    if (!value) return Promise.resolve({ refreshed: false, reason: 'unreadable' });
    (this.#householdAuth[householdId] ??= {})[service] = value;
    return Promise.resolve({ refreshed: true });
  }

  getUserAuth(username, service) {
    return this.#userAuth[username]?.[service] ?? null;
  }

  /**
   * Re-read one user file now (a CLI refreshed the token, or it was edited by
   * hand). A deleted file reads as null; an unparseable one keeps memory.
   * @returns {Promise<object|null>} a copy
   */
  async readUserAuthFresh(username, service) {
    const rel = authFilePath('user', { username, service });
    if (!fileExists(path.join(this.#dataDir, rel))) {
      if (this.#userAuth[username]) delete this.#userAuth[username][service];
      return null;
    }
    const value = this.#loadYaml(rel);
    if (!value && service === 'otp') return null;
    if (value) (this.#userAuth[username] ??= {})[service] = value;
    const current = this.getUserAuth(username, service);
    return current ? structuredClone(current) : null;
  }

  getHouseholdAuth(householdId, service) {
    return this.#householdAuth[householdId]?.[service] ?? null;
  }

  // ─── Public: Writes ─────────────────────────────────

  setSecret(key, value) {
    this.#secrets[key] = value;
    this.#writeYaml(authFilePath('secrets'), this.#secrets);
  }

  setSystemAuth(platform, key, value) {
    this.#systemAuth[platform] ??= {};
    this.#systemAuth[platform][key] = value;
    this.#writeYaml(authFilePath('system', { service: platform }), this.#systemAuth[platform]);
  }

  setUserAuth(username, service, value) {
    this.#userAuth[username] ??= {};
    this.#userAuth[username][service] = value;
    this.#writeYaml(authFilePath('user', { username, service }), value);
  }

  commitHouseholdAuth(householdId, service, expected, value) {
    return commitHouseholdAuthFile({
      dataDir: this.#dataDir, householdId, service, expected,
      read: rel => this.#loadYaml(rel), cached: key => this.getHouseholdAuth(householdId, key),
      encode: () => value,
      publish: () => {
        const entries = this.#householdAuth[householdId] ??= {};
        if (value === null) delete entries[service];
        else entries[service] = value;
      },
    });
  }

  setHouseholdAuth(householdId, service, value) {
    this.#householdAuth[householdId] ??= {};
    this.#householdAuth[householdId][service] = value;
    this.#writeYaml(authFilePath('household', { householdId, service }), value);
  }
}

export default YamlSecretsProvider;
