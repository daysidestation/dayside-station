/**
 * ProofPolicy: the rules for when a key may be enrolled and when a proof counts.
 * Pure; times come in as milliseconds.
 *
 * @module device-trust/domain/ProofPolicy
 */

/** A signature's signedAt may be this far from the server's clock either way. */
export const SIGNED_AT_SKEW_MS = 120_000;
/** An interactive challenge (enrollment, a hello, a tap) lives this long. */
export const INTERACTIVE_CHALLENGE_TTL_MS = 120_000;
/** The contexts a challenge is issued for. `enroll` never signs a statement. */
export const CHALLENGE_CONTEXTS = Object.freeze(['enroll', 'approval:decide', 'nfc:tap', 'nfc:admin', 'otp:enroll', 'otp:assign', 'push:hello', 'notification:press', 'admin:unlock']);

/** KeyMint purpose SIGN. */
const PURPOSE_SIGN = 2;
/** HardwareAuthenticatorType: 1 the screen lock, 2 a fingerprint (any Class 3 biometric). */
const AUTH_SCREEN_LOCK = 1;
const AUTH_BIOMETRIC = 2;

/** True when signedAt (ISO-8601 with offset) is within the skew of now. */
export function signedAtFresh(signedAt, nowMs) {
  const at = Date.parse(signedAt);
  return Number.isFinite(at) && Math.abs(at - nowMs) <= SIGNED_AT_SKEW_MS;
}

/** A signer digest as config may write it (colons, upper case) in the form attestation gives it. */
export function normalizeSignerDigest(value) {
  return typeof value === 'string' ? value.replace(/[:\s]/g, '').toLowerCase() : '';
}

/**
 * Why an attestation does not allow this key, or null when it does. The checks of
 * spec 7.2, in order. `facts` come from the attestation verifier after the chain
 * verified to a pinned root.
 *
 * @param {Object} facts
 * @param {string} facts.leafPublicKeySpki - base64url
 * @param {string} facts.challenge - base64url attestationChallenge
 * @param {string} facts.attestationSecurityLevel - Software | TrustedEnvironment | StrongBox
 * @param {number[]} facts.purposes - hardware-enforced
 * @param {boolean} facts.noAuthRequired - hardware-enforced
 * @param {number|null} facts.userAuthType - hardware-enforced
 * @param {number|null} facts.authTimeout - hardware-enforced
 * @param {string|null} facts.verifiedBootState
 * @param {string[]} facts.packageNames
 * @param {string[]} facts.signerDigests - lower-case hex SHA-256
 * @param {Object} expected
 * @param {string} expected.publicKeySpki - base64url, what the device sent
 * @param {string} expected.nonce - base64url, the enrollment challenge's
 * @param {'device'|'biometric'|'unlock'} expected.purpose
 * @param {string[]} expected.allowedPackages
 * @param {string[]} expected.allowedSigners
 * @returns {string|null}
 */
export function attestationRefusal(facts, expected) {
  if (!facts) return 'no_attestation';
  if (facts.leafPublicKeySpki !== expected.publicKeySpki) return 'public_key_mismatch';
  if (facts.challenge !== expected.nonce) return 'challenge_mismatch';
  if (!['TrustedEnvironment', 'StrongBox'].includes(facts.attestationSecurityLevel)) return 'software_key';
  if (!Array.isArray(facts.purposes) || !facts.purposes.includes(PURPOSE_SIGN)) return 'not_a_signing_key';
  const packages = new Set((expected.allowedPackages ?? []).filter(Boolean));
  if (!packages.size) return 'no_packages_configured';
  if (!(facts.packageNames ?? []).some((name) => packages.has(name))) return 'package_not_allowed';
  const signers = new Set((expected.allowedSigners ?? []).map(normalizeSignerDigest).filter(Boolean));
  if (!signers.size) return 'no_signers_configured';
  if (!(facts.signerDigests ?? []).some((digest) => signers.has(normalizeSignerDigest(digest)))) return 'signer_not_allowed';
  if (facts.verifiedBootState !== 'Verified') return 'boot_not_verified';
  if (expected.purpose === 'biometric') {
    if (facts.noAuthRequired) return 'biometric_key_needs_no_auth';
    if (!Number.isInteger(facts.userAuthType) || (facts.userAuthType & AUTH_BIOMETRIC) === 0) return 'biometric_key_not_biometric';
    if (facts.userAuthType & AUTH_SCREEN_LOCK) return 'biometric_key_accepts_screen_lock';
    if (facts.authTimeout != null) return 'biometric_key_has_timeout';
  }
  if (expected.purpose === 'unlock') {
    if (facts.noAuthRequired || !Number.isInteger(facts.userAuthType)
      || (facts.userAuthType & (AUTH_BIOMETRIC | AUTH_SCREEN_LOCK)) === 0) return 'unlock_key_needs_no_auth';
    if (facts.authTimeout != null) return 'unlock_key_has_timeout';
  }
  return null;
}

/** How the key is protected, for the record: `none`, `biometric-per-use` or `lock-per-use`. */
export function userAuthLabel(facts) {
  if (facts?.noAuthRequired || facts?.userAuthType == null) return 'none';
  if (facts.authTimeout != null) return 'other';
  if (facts.userAuthType & AUTH_SCREEN_LOCK) return 'lock-per-use';
  return facts.userAuthType & AUTH_BIOMETRIC ? 'biometric-per-use' : 'other';
}
