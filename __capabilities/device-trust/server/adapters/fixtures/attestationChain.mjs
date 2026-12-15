/**
 * Test support: builds Android-style key attestation chains (root, intermediate,
 * leaf with a KeyDescription extension) from keys made in the test, so every rule
 * can be tried on a chain that differs from a good one in exactly one way. The
 * root is the test's own and is passed to the verifier in place of Google's.
 */
import { generateKeyPairSync, sign } from 'node:crypto';

function length(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(identifier, content) {
  return Buffer.concat([identifier, length(content.length), content]);
}

const universal = (tag, content, constructed = false) => tlv(Buffer.from([(constructed ? 0x20 : 0) | tag]), content);
export const seq = (...parts) => universal(0x10, Buffer.concat(parts), true);
export const set = (...parts) => universal(0x11, Buffer.concat(parts), true);
export const octets = (buf) => universal(0x04, Buffer.from(buf));
export const nul = () => universal(0x05, Buffer.alloc(0));
export const bool = (v) => universal(0x01, Buffer.from([v ? 0xff : 0]));

function intBytes(n) {
  if (n === 0) return Buffer.from([0]);
  const bytes = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return Buffer.from(bytes);
}
export const int = (n) => universal(0x02, intBytes(n));
export const enumerated = (n) => universal(0x0a, intBytes(n));

export function oid(dotted) {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [40 * a + b];
  for (const part of rest) {
    const bytes = [];
    let v = part;
    do { bytes.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
    for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
    out.push(...bytes);
  }
  return universal(0x06, Buffer.from(out));
}

/** [n] EXPLICIT, context-specific constructed, high tag numbers too. */
export function explicit(n, inner) {
  if (n < 31) return tlv(Buffer.from([0xa0 | n]), inner);
  const bytes = [];
  let v = n;
  do { bytes.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
  for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
  return tlv(Buffer.from([0xbf, ...bytes]), inner);
}

const utf8 = (s) => universal(0x0c, Buffer.from(s, 'utf8'));
const utcTime = (s) => universal(0x17, Buffer.from(s, 'ascii'));
const bitString = (buf) => universal(0x03, Buffer.concat([Buffer.from([0]), buf]));
const name = (cn) => seq(set(seq(oid('2.5.4.3'), utf8(cn))));
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

export const KEY_DESCRIPTION_OID = '1.3.6.1.4.1.11129.2.1.17';

function certificate({ subject, issuer, subjectKey, issuerKey, serial, extensions = [] }) {
  const spki = subjectKey.export({ type: 'spki', format: 'der' });
  const tbsParts = [
    explicit(0, int(2)), int(serial), ECDSA_SHA256, name(issuer),
    seq(utcTime('200101000000Z'), utcTime('491231235959Z')), name(subject), spki,
  ];
  if (extensions.length) tbsParts.push(explicit(3, seq(...extensions)));
  const tbs = seq(...tbsParts);
  const signature = sign('sha256', tbs, issuerKey);
  return seq(tbs, ECDSA_SHA256, bitString(signature));
}

/**
 * The KeyDescription of an attested key. Defaults describe a good TEE signing key
 * of the phone package, with no user authentication.
 */
export function keyDescription({
  challenge, securityLevel = 1, purposes = [2, 3], noAuthRequired = true, userAuthType = null,
  authTimeout = null, bootState = 0, packageName = 'dev.daysidestation.dayside.phone', signerDigest,
  attestationVersion = 300,
} = {}) {
  const hardware = [explicit(1, set(...purposes.map(int))), explicit(2, int(3)), explicit(3, int(256))];
  if (noAuthRequired) hardware.push(explicit(503, nul()));
  if (userAuthType != null) hardware.push(explicit(504, int(userAuthType)));
  if (authTimeout != null) hardware.push(explicit(505, int(authTimeout)));
  hardware.push(explicit(704, seq(octets(Buffer.alloc(32, 7)), bool(true), enumerated(bootState), octets(Buffer.alloc(32, 9)))));
  const applicationId = seq(set(seq(octets(Buffer.from(packageName, 'utf8')), int(310))), set(octets(signerDigest)));
  const software = [explicit(701, int(1_700_000_000)), explicit(709, octets(applicationId))];
  return seq(
    int(attestationVersion), enumerated(securityLevel), int(attestationVersion), enumerated(securityLevel),
    octets(challenge), octets(Buffer.alloc(0)), seq(...software), seq(...hardware),
  );
}

/** Keys for a root and an intermediate, made once per suite (key generation is the slow part). */
export function makeAuthority() {
  const root = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const intermediate = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rootCert = certificate({
    subject: 'Test Attestation Root', issuer: 'Test Attestation Root',
    subjectKey: root.publicKey, issuerKey: root.privateKey, serial: 1,
  });
  const intermediateCert = certificate({
    subject: 'Test Attestation Intermediate', issuer: 'Test Attestation Root',
    subjectKey: intermediate.publicKey, issuerKey: root.privateKey, serial: 2,
  });
  const pem = `-----BEGIN CERTIFICATE-----\n${rootCert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { root, intermediate, rootCert, intermediateCert, rootPem: pem };
}

/**
 * A chain for a new key: [leaf, intermediate, root] as base64 DER, the key's
 * public SPKI (base64url) and its private key (to sign proofs in tests).
 * `description` options go to keyDescription; `leafKey` reuses a key pair.
 */
export function attestedKey(authority, { description = {}, leafKey = null, withExtension = true, signLeafWith = null } = {}) {
  const key = leafKey ?? generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const extensions = withExtension
    ? [seq(oid(KEY_DESCRIPTION_OID), octets(keyDescription(description)))]
    : [];
  const leaf = certificate({
    subject: 'Android Keystore Key', issuer: 'Test Attestation Intermediate',
    subjectKey: key.publicKey, issuerKey: signLeafWith ?? authority.intermediate.privateKey, serial: 3, extensions,
  });
  const spki = key.publicKey.export({ type: 'spki', format: 'der' });
  return {
    chain: [leaf, authority.intermediateCert, authority.rootCert].map((der) => der.toString('base64')),
    publicKey: spki.toString('base64url'),
    privateKey: key.privateKey,
    keyPair: key,
  };
}
