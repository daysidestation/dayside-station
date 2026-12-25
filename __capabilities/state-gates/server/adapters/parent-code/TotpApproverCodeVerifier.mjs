import { resolveCardAssignments } from './OtpCardAssignments.mjs';
import { scopedCredentials } from "../../domain/services/ScopedTotp.mjs";
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { IParentCodeVerifier } from '../../application/ports/IParentCodeVerifier.mjs';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 (spaces, '=' and case ignored) to bytes; null for anything else. Never echoes it. */
export function base32Bytes(secret, strict = false) {
  if (typeof secret !== 'string') return null;
  const compact = secret.replace(/\s/g, '');
  const text = compact.replace(/=/g, '').toUpperCase();
  if (strict && (!/^[A-Za-z2-7]+=*$/.test(compact)
    || ![0, 2, 4, 5, 7].includes(text.length % 8)
    || (compact.includes('=') && compact.length !== Math.ceil(text.length / 8) * 8))) return null;
  if (!text) return null;
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = BASE32.indexOf(char);
    if (value < 0) return null;
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (strict && (buffer & ((1 << bits) - 1))) return null;
  return out.length >= 10 ? Buffer.from(out) : null;
}

/** The six-digit code for one step (RFC 4226 HOTP over HMAC-SHA1). */
export function totpCode(key, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', key).update(counter).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary = ((hash[offset] & 0x7f) << 24) | (hash[offset + 1] << 16) | (hash[offset + 2] << 8) | hash[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}

// Compare effective SHA-1 HMAC keys, including zero padding and long-key normalization.
function effectiveKey(key) {
  const block = Buffer.alloc(64);
  (key.length > 64 ? createHash('sha1').update(key).digest() : key).copy(block);
  return block;
}

// Enrollment and the gate must reject exactly the same malformed or
// duplicate credentials, including duplicates of disabled entries.
export function activeTotpKeys(legacySecret, credentials, legacyRole) {
  const entries = scopedCredentials(legacySecret, credentials, legacyRole);
  if (!entries) return null;
  const keys = [];
  const active = [];
  for (const { id, owner, kind, secret, enabled, legacy, enrollmentStep } of entries) {
    const key = base32Bytes(secret, !legacy);
    if (!key) return null;
    const block = effectiveKey(key);
    if (keys.some(previous => previous.equals(block))) return null;
    keys.push(block);
    if (enabled) active.push({ key, enrollmentStep, proof: { credentialId: id, owner, kind } });
  }
  return active;
}

/** Read each household's credentials afresh. Never retain secrets between attempts. */
export class TotpApproverCodeVerifier extends IParentCodeVerifier {
  #loadSecret;
  #loadCredentials;
  #loadAssignments;

  constructor({ loadSecret, loadCredentials = () => undefined, loadAssignments = () => null }) {
    super();
    if (typeof loadSecret !== 'function' || typeof loadCredentials !== 'function') throw new TypeError('Invalid credential loaders');
    this.#loadSecret = loadSecret;
    this.#loadCredentials = loadCredentials;
    this.#loadAssignments = loadAssignments;
  }

  async #active(householdId, legacyRole) {
    try {
      const legacy = await this.#loadSecret(householdId);
      const credentials = await this.#loadCredentials(householdId);
      const active = activeTotpKeys(legacy, credentials, legacyRole);
      if (!active) return [];
      const document = await this.#loadAssignments(householdId);
      if (document == null) return active;
      return resolveCardAssignments({ householdId, credentials, active, document }).active;
    } catch {
      return [];
    }
  }

  async isConfigured(householdId, legacyRole, eligible = () => true) {
    return (await this.#active(householdId, legacyRole)).some(({ proof }) => eligible(proof));
  }

  async verify(householdId, code, steps, legacyRole) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
    const given = Buffer.from(code);
    let match = null;
    for (const { key, enrollmentStep, proof } of await this.#active(householdId, legacyRole)) {
      for (const step of steps) {
        if (!timingSafeEqual(Buffer.from(totpCode(key, step)), given)) continue;
        if (match || (enrollmentStep != null && step <= enrollmentStep)) return null;
        match = { ...proof, step };
      }
    }
    return match;
  }
}

export default TotpApproverCodeVerifier;
