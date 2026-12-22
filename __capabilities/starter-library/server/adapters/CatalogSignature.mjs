import { createPublicKey, KeyObject, verify } from 'node:crypto';

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * Canonical signed JSON uses UTF-8, sorted UTF-16 object keys, safe integers,
 * JSON string escaping, and no insignificant whitespace. Array order is part
 * of the document. A depth limit bounds the work of encoding nested inputs.
 */
export function encodeCanonicalJson(value) {
  function encode(entry, depth) {
    if (depth > 64) throw new TypeError('Signed JSON is too deeply nested');
    if (entry === null || typeof entry === 'string' || typeof entry === 'boolean'
      || Number.isSafeInteger(entry)) return JSON.stringify(entry);
    if (Array.isArray(entry)) {
      return '[' + Array.from(entry, child => encode(child, depth + 1)).join(',') + ']';
    }
    if (entry && typeof entry === 'object'
      && [Object.prototype, null].includes(Object.getPrototypeOf(entry))) {
      const members = Object.keys(entry).sort().map(key =>
        JSON.stringify(key) + ':' + encode(entry[key], depth + 1));
      return '{' + members.join(',') + '}';
    }
    throw new TypeError('Invalid signed JSON value');
  }

  return Buffer.from(encode(value, 0));
}

/** Uses only the public key supplied by the trusted station composition. */
export function resolveSigningKey(publicKey, kind = 'catalog') {
  if (!publicKey) {
    throw fail(kind + '_trust_unconfigured', 'Starter Library requires a separately configured public key');
  }
  try {
    const key = typeof publicKey === 'string' && publicKey.startsWith('-----BEGIN PUBLIC KEY-----')
      ? createPublicKey(publicKey) : publicKey;
    if (!(key instanceof KeyObject) || key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') {
      throw new TypeError('Expected an Ed25519 public key');
    }
    return key;
  } catch {
    throw fail('invalid_' + kind + '_trust', 'Starter Library requires an Ed25519 public key');
  }
}

export function verifySignedJson(documentBytes, signature, publicKey, kind = 'catalog') {
  const key = resolveSigningKey(publicKey, kind);
  const invalidSignature = 'invalid_' + kind + '_signature';
  if (!(documentBytes instanceof Uint8Array) || !(signature instanceof Uint8Array) || signature.length !== 64) {
    throw fail(invalidSignature, 'Starter Library requires bytes and a detached Ed25519 signature');
  }
  const bytes = Buffer.from(documentBytes);
  if (!verify(null, bytes, key, Buffer.from(signature))) {
    throw fail(invalidSignature, 'Starter Library signature does not match the trusted key');
  }

  try {
    const document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (bytes.equals(encodeCanonicalJson(document))) return document;
  } catch {
    // Canonical encoding and UTF-8 parsing share the same verification error.
  }
  throw fail('noncanonical_' + kind, 'Starter Library requires canonical UTF-8 JSON');
}

export const verifySignedCatalog = (bytes, signature, publicKey) =>
  verifySignedJson(bytes, signature, publicKey);
