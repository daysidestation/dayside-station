/**
 * ProofStatement: the exact text a device signs to prove a decision, and the
 * phone builds the same bytes (dev.daysidestation.dayside.core.ProofStatement). Both
 * suites read shared/contracts/fixtures/proof-statement.json.
 *
 * Eight UTF-8 lines joined by "\n", no trailing newline:
 *
 *   dayside-proof/v1
 *   <deviceId>
 *   <keyId>
 *   <context>     approval:decide | nfc:tap | nfc:admin | otp:enroll | otp:assign | push:hello | notification:press | admin:unlock
 *   <subject>     the request, tap, notification or challenge it is about
 *   <digest>      base64url SHA-256 of the canonical JSON of the decision, or of {}
 *   <nonce>       the challenge's nonce
 *   <signedAt>    ISO-8601 with an offset
 *
 * The decision is `{decision, terms, message}` with absent fields as null.
 * Canonical JSON: object keys sorted by UTF-16 code units, no whitespace,
 * strings escaped as JSON.stringify escapes them, numbers safe integers only.
 *
 * @module device-trust/domain/ProofStatement
 */
import { createHash } from 'node:crypto';

export const PROOF_VERSION = 'dayside-proof/v1';

export const PROOF_CONTEXTS = Object.freeze(['approval:decide', 'nfc:tap', 'nfc:admin', 'otp:enroll', 'otp:assign', 'push:hello', 'notification:press', 'admin:unlock']);

const FIELD = /^[^\n\r]{1,200}$/;
const SIGNED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/** Canonical JSON of a value (see the module header). Throws on what it cannot write the same way twice. */
export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('canonical JSON holds safe integers only');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  throw new TypeError(`canonical JSON cannot hold a ${typeof value}`);
}

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The digest line: of `{decision, terms, message}` (absent ones null), or of `{}`
 * when there is no decision (a hello, a tap).
 * @param {{decision?: string, terms?: unknown, message?: string}|null} [decision]
 */
export function decisionDigest(decision = null) {
  const body = decision == null
    ? {}
    : { decision: decision.decision ?? null, terms: decision.terms ?? null, message: decision.message ?? null };
  return base64url(createHash('sha256').update(canonicalJson(body), 'utf8').digest());
}

/**
 * The statement's text. Throws a TypeError naming the field that cannot be
 * written (a newline in it, empty, or an unknown context).
 * @param {{deviceId: string, keyId: string, context: string, subject: string, digest: string, nonce: string, signedAt: string}} fields
 */
export function buildProofStatement({ deviceId, keyId, context, subject, digest, nonce, signedAt }) {
  const fields = { deviceId, keyId, context, subject, digest, nonce, signedAt };
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== 'string' || !FIELD.test(value)) throw new TypeError(`proof statement field ${name} is not one line of 1-200 characters`);
  }
  if (!PROOF_CONTEXTS.includes(context)) throw new TypeError(`proof statement context ${context} is not one of ${PROOF_CONTEXTS.join(', ')}`);
  if (!SIGNED_AT.test(signedAt)) throw new TypeError('proof statement signedAt is not ISO-8601 with an offset');
  return [PROOF_VERSION, deviceId, keyId, context, subject, digest, nonce, signedAt].join('\n');
}
