// __backend/src/1_adapters/secrets/YamlSecretsProvider.mjs

import path from 'path';
import yaml from 'js-yaml';
import { commitHouseholdAuthFile } from './commitHouseholdAuth.mjs';
import { ISecretsProvider } from '#system/secrets/ISecretsProvider.mjs';
import {
  fileExists, getLinkStatsIfPresent, loadYamlForUpdate, loadYamlFromPath, saveYamlToPath, strictYamlExists,
} from '#system/utils/FileIO.mjs';
import { loadAuthTree, authFilePath } from './authTree.mjs';

const REFRESH_INTERVAL_MS = 30_000;
const isMap = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const canonicalOnly = relativePath => relativePath === authFilePath('secrets') || /\/auth\/otp(?:-assignments|-policy)?\.yml$/.test(relativePath);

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

  // The service tree reads both suffixes. Updating the other spelling
  // would create a second document whose precedence depends on directory order.
  #readDocument(relativePath) {
    const canonical = path.join(this.#dataDir, relativePath);
    const alternate = canonical.replace(/\.yml$/, '.yaml');
    const legacy = strictYamlExists(alternate);
    if (legacy && (canonicalOnly(relativePath) || strictYamlExists(canonical))) {
      throw Object.assign(new Error('Conflicting YAML paths'), { code: 'YAML_CONFLICT' });
    }
    const file = legacy ? alternate : canonical;
    const { found, value } = loadYamlForUpdate(file, isMap);
    return { file, found, value };
  }

  #refreshDocument(relativePath) {
    // Preserve the exact lookup and failure behavior of the OTP readers.
    if (canonicalOnly(relativePath)) {
      const found = fileExists(path.join(this.#dataDir, relativePath));
      return { found, value: found ? this.#loadYaml(relativePath) : null };
    }
    try { return this.#readDocument(relativePath); }
    catch { return { found: undefined, value: null }; }
  }

  #writeYaml(relativePath, update) {
    try {
      const { file, value } = this.#readDocument(relativePath);
      // An atomic rename would replace the link and leave its target unchanged.
      if (getLinkStatsIfPresent(file)?.isSymbolicLink()) {
        throw Object.assign(new Error('Cannot replace a YAML link'), { code: 'YAML_LINK' });
      }
      const next = update(value);
      if (!isMap(next)) throw Object.assign(new Error('Expected a mapping'), { code: 'YAML_WRONG_SHAPE' });
      // Callers can omit optional values with undefined. YAML drops those
      // keys and stores null in arrays. Prepare the reader's view before
      // saving so no fallible read is needed after publication.
      const snapshot = yaml.load(yaml.dump(next, { lineWidth: -1 }));
      saveYamlToPath(file, snapshot, { lineWidth: -1, newFileMode: 0o600 });
      return snapshot;
    } catch (err) {
      // A parser or serializer error can quote the document, including in its cause.
      throw Object.assign(new Error('Failed to update plain YAML document'), { code: err?.code });
    }
  }

  #writeKey(relativePath, key, value) {
    // The YAML serializer silently omits undefined properties.
    if (value === undefined) throw new TypeError('Expected a value for the YAML key');
    return this.#writeYaml(relativePath, current => ({ ...current, [key]: value }));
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
    const { value } = this.#refreshDocument(rel);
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
    const { found, value } = this.#refreshDocument(rel);
    if (found === false) {
      if (this.#userAuth[username]) delete this.#userAuth[username][service];
      return null;
    }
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
    this.#secrets = this.#writeKey(authFilePath('secrets'), key, value);
  }

  setSystemAuth(platform, key, value) {
    const rel = authFilePath('system', { service: platform });
    this.#systemAuth[platform] = this.#writeKey(rel, key, value);
  }

  setUserAuth(username, service, value) {
    const next = this.#writeYaml(authFilePath('user', { username, service }), () => value);
    (this.#userAuth[username] ??= {})[service] = next;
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
    const next = this.#writeYaml(authFilePath('household', { householdId, service }), () => value);
    (this.#householdAuth[householdId] ??= {})[service] = next;
  }
}

export default YamlSecretsProvider;
