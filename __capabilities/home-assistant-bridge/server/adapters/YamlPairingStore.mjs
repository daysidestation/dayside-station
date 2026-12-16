/**
 * YamlPairingStore: Home Assistant pairings as one household YAML file,
 * `{codes: {<sha256>: {expiresAt}}, pairings: {<id>: {tokenHash, label,
 * createdAt, lastSeenAt}}}`.
 *
 * A pairing code is 8 characters, valid 10 minutes and single use; redeeming
 * it returns a bearer token. Only SHA-256 hashes of codes and tokens reach
 * disk, in a file kept owner-only (0600) after every write. Every call reads `<base>.yml`
 * again (the exact file it writes, never a `.yaml` sibling) and writes with
 * `saveYamlToPathAtomic`, keeping top-level keys it does not know, following
 * YamlDeviceKeyStore. A document that is not a mapping throws rather than
 * reading as empty; a single corrupt pairing entry is skipped by `verify`.
 *
 * Safe within one process only: each call is a synchronous read-modify-write,
 * so concurrent writers in other processes can lose updates.
 *
 * @module home-assistant-bridge/adapters/YamlPairingStore
 */
import crypto from 'node:crypto';
import { loadYaml, saveYamlToPathAtomic, getStats, changeModeAsync } from '#system/utils/FileIO.mjs';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_TTL_MS = 10 * 60_000;
const FILE_MODE = 0o600;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const normalizeCode = code => String(code ?? '').replace(/[\s-]+/g, '').toUpperCase();
const isMapping = value => value != null && typeof value === 'object' && !Array.isArray(value);
const refused = () => Object.assign(new Error('Pairing code is invalid or expired'), { name: 'AuthorizationError', code: 'PAIRING_CODE_INVALID', status: 401 });

export class YamlPairingStore {
  #basePath;

  /** @param {{basePath: () => string}} deps - the file's path without extension */
  constructor({ basePath }) {
    if (typeof basePath !== 'function') throw new TypeError('YamlPairingStore requires basePath');
    this.#basePath = basePath;
  }

  #file() { return `${this.#basePath()}.yml`; }

  #read() {
    const document = loadYaml(this.#file());
    if (document == null) return { codes: {}, pairings: {} };
    if (!isMapping(document)) throw new Error('Pairing store is not a mapping');
    return {
      ...document,
      codes: isMapping(document.codes) ? document.codes : {},
      pairings: isMapping(document.pairings) ? document.pairings : {},
    };
  }

  /** Owner-only after every write, so a file someone created wider is tightened. */
  async #write(document) {
    const file = this.#file();
    saveYamlToPathAtomic(file, document, { newFileMode: FILE_MODE, preserveMode: true });
    if (((getStats(file)?.mode ?? 0) & 0o777) !== FILE_MODE) await changeModeAsync(file, FILE_MODE);
  }

  async createCode({ now }) {
    const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    const data = this.#read();
    for (const [h, entry] of Object.entries(data.codes)) if (!(entry?.expiresAt > now)) delete data.codes[h];
    data.codes[hash(code)] = { expiresAt: now + CODE_TTL_MS };
    await this.#write(data);
    return { code, expiresAt: now + CODE_TTL_MS };
  }

  async redeem({ code, label, now }) {
    const data = this.#read();
    const key = hash(normalizeCode(code));
    const entry = data.codes[key];
    if (!entry || !(entry.expiresAt > now)) throw refused();
    delete data.codes[key];
    const token = crypto.randomBytes(32).toString('base64url');
    const pairingId = crypto.randomUUID();
    data.pairings[pairingId] = { tokenHash: hash(token), label: String(label || 'Home Assistant').slice(0, 80), createdAt: now, lastSeenAt: null };
    await this.#write(data);
    return { pairingId, token };
  }

  async verify(token) {
    if (typeof token !== 'string' || !token) return null;
    const candidate = Buffer.from(hash(token), 'hex');
    for (const [id, p] of Object.entries(this.#read().pairings)) {
      if (typeof p?.tokenHash !== 'string' || !SHA256_HEX.test(p.tokenHash)) continue;
      if (crypto.timingSafeEqual(Buffer.from(p.tokenHash, 'hex'), candidate)) {
        return { id, label: p.label, createdAt: p.createdAt, lastSeenAt: p.lastSeenAt };
      }
    }
    return null;
  }

  async touch(pairingId, now) {
    const data = this.#read();
    if (!isMapping(data.pairings[pairingId])) return;
    data.pairings[pairingId].lastSeenAt = now;
    await this.#write(data);
  }

  async list() {
    return Object.entries(this.#read().pairings).map(([id, p]) => ({ id, label: p?.label, createdAt: p?.createdAt, lastSeenAt: p?.lastSeenAt }));
  }

  /** @returns {Promise<boolean>} false when the id is unknown (the file is not rewritten) */
  async revoke(pairingId) {
    const data = this.#read();
    if (!Object.hasOwn(data.pairings, pairingId)) return false;
    delete data.pairings[pairingId];
    await this.#write(data);
    return true;
  }
}
export default YamlPairingStore;
