/**
 * YamlPairingStore: Home Assistant pairings as one household YAML file,
 * `{codes: {<sha256>: {expiresAt}}, pairings: {<id>: {tokenHash, label,
 * createdAt, lastSeenAt}}}`.
 *
 * A pairing code is 8 characters, valid 10 minutes and single use; redeeming
 * it returns a bearer token. Only SHA-256 hashes of codes and tokens reach
 * disk. Every call reads the file again and writes with
 * `saveYamlToPathAtomic`, following YamlDeviceKeyStore.
 *
 * @module home-assistant-bridge/adapters/YamlPairingStore
 */
import crypto from 'node:crypto';
import { loadYaml, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_TTL_MS = 10 * 60_000;
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const refused = () => Object.assign(new Error('Pairing code is invalid or expired'), { code: 'PAIRING_CODE_INVALID', status: 401 });

export class YamlPairingStore {
  #basePath;

  /** @param {{basePath: () => string}} deps - the file's path without extension */
  constructor({ basePath }) {
    if (typeof basePath !== 'function') throw new TypeError('YamlPairingStore requires basePath');
    this.#basePath = basePath;
  }

  #read() { const data = loadYaml(this.#basePath()) ?? {}; return { codes: data.codes ?? {}, pairings: data.pairings ?? {} }; }
  #write(data) { saveYamlToPathAtomic(`${this.#basePath()}.yml`, data); }

  async createCode({ now }) {
    const bytes = crypto.randomBytes(8);
    const code = [...bytes].map(b => ALPHABET[b % ALPHABET.length]).join('');
    const data = this.#read();
    for (const [h, entry] of Object.entries(data.codes)) if (entry.expiresAt <= now) delete data.codes[h];
    data.codes[hash(code)] = { expiresAt: now + CODE_TTL_MS };
    this.#write(data);
    return { code, expiresAt: now + CODE_TTL_MS };
  }

  async redeem({ code, label, now }) {
    const data = this.#read();
    const key = hash(String(code ?? '').toUpperCase());
    const entry = data.codes[key];
    if (!entry || entry.expiresAt <= now) throw refused();
    delete data.codes[key];
    const token = crypto.randomBytes(32).toString('base64url');
    const pairingId = crypto.randomUUID();
    data.pairings[pairingId] = { tokenHash: hash(token), label: String(label || 'Home Assistant').slice(0, 80), createdAt: now, lastSeenAt: null };
    this.#write(data);
    return { pairingId, token };
  }

  async verify(token) {
    if (typeof token !== 'string' || !token) return null;
    const candidate = Buffer.from(hash(token), 'hex');
    for (const [id, p] of Object.entries(this.#read().pairings)) {
      const stored = Buffer.from(p.tokenHash, 'hex');
      if (stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate)) {
        return { id, label: p.label, createdAt: p.createdAt, lastSeenAt: p.lastSeenAt };
      }
    }
    return null;
  }

  async touch(pairingId, now) {
    const data = this.#read();
    if (!data.pairings[pairingId]) return;
    data.pairings[pairingId].lastSeenAt = now;
    this.#write(data);
  }

  async list() {
    return Object.entries(this.#read().pairings).map(([id, p]) => ({ id, label: p.label, createdAt: p.createdAt, lastSeenAt: p.lastSeenAt }));
  }

  async revoke(pairingId) {
    const data = this.#read();
    delete data.pairings[pairingId];
    this.#write(data);
  }
}
export default YamlPairingStore;
