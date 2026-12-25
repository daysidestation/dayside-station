/**
 * DeviceKey: one Keystore key a household device holds, as the backend knows it.
 *
 * - purpose `device` signs without user presence (hellos, taps, low-tier presses);
 *   `biometric` signs only after a Class 3 biometric, once per signature;
 *   `unlock` signs after a finger or the device's screen lock, once per signature,
 *   and only to open Admin. It stands in for neither of the others.
 * - status `pending` (enrolled with a valid attestation, waiting for the owner),
 *   `active` (confirmed by the owner), `revoked` (by the owner, or replaced by a
 *   newer active key of the same purpose).
 *
 * Immutable: confirm and revoke answer a new key. The public key is SPKI DER,
 * base64url; it is never a secret, and it is still never logged in full.
 *
 * @module device-trust/domain/DeviceKey
 */

export const KEY_PURPOSES = Object.freeze(['device', 'biometric', 'unlock']);
export const KEY_STATUSES = Object.freeze(['pending', 'active', 'revoked']);
export const SECURITY_LEVELS = Object.freeze(['TrustedEnvironment', 'StrongBox']);

const DEVICE_ID = /^[A-Za-z0-9._-]{1,96}$/;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export class DeviceKeyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DeviceKeyError';
  }
}

function requireString(value, pattern, name) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new DeviceKeyError(`DeviceKey ${name} is invalid`);
  return value;
}

function optionalIso(value, name) {
  if (value == null) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new DeviceKeyError(`DeviceKey ${name} is not a time`);
  return value;
}

export class DeviceKey {
  /**
   * @param {Object} props
   * @param {string} props.deviceId
   * @param {string} props.keyId
   * @param {'device'|'biometric'|'unlock'} props.purpose
   * @param {string} props.publicKeySpki - base64url SPKI DER
   * @param {{securityLevel: string, verifiedBoot: string, packageName: string, signerDigest: string, userAuth: string}} props.attestation
   * @param {'pending'|'active'|'revoked'} [props.status]
   * @param {string} props.enrolledAt
   * @param {string|null} [props.confirmedAt]
   * @param {string|null} [props.confirmedBy]
   * @param {string|null} [props.revokedAt]
   * @param {string|null} [props.revokedBy]
   * @param {string|null} [props.revokedReason]
   */
  constructor(props) {
    if (!props || typeof props !== 'object') throw new DeviceKeyError('DeviceKey needs its fields');
    this.deviceId = requireString(props.deviceId, DEVICE_ID, 'deviceId');
    this.keyId = requireString(props.keyId, KEY_ID, 'keyId');
    if (!KEY_PURPOSES.includes(props.purpose)) throw new DeviceKeyError('DeviceKey purpose is not device, biometric or unlock');
    this.purpose = props.purpose;
    this.publicKeySpki = requireString(props.publicKeySpki, BASE64URL, 'publicKeySpki');
    const status = props.status ?? 'pending';
    if (!KEY_STATUSES.includes(status)) throw new DeviceKeyError('DeviceKey status is not pending, active or revoked');
    this.status = status;
    const a = props.attestation ?? {};
    if (!SECURITY_LEVELS.includes(a.securityLevel)) throw new DeviceKeyError('DeviceKey attestation security level is not hardware');
    this.attestation = Object.freeze({
      securityLevel: a.securityLevel,
      verifiedBoot: String(a.verifiedBoot ?? ''),
      packageName: String(a.packageName ?? ''),
      signerDigest: String(a.signerDigest ?? ''),
      userAuth: String(a.userAuth ?? 'none'),
    });
    this.enrolledAt = optionalIso(props.enrolledAt, 'enrolledAt');
    if (!this.enrolledAt) throw new DeviceKeyError('DeviceKey enrolledAt is required');
    this.confirmedAt = optionalIso(props.confirmedAt, 'confirmedAt');
    this.confirmedBy = props.confirmedBy ?? null;
    this.revokedAt = optionalIso(props.revokedAt, 'revokedAt');
    this.revokedBy = props.revokedBy ?? null;
    this.revokedReason = props.revokedReason ?? null;
    Object.freeze(this);
  }

  get active() { return this.status === 'active'; }

  /** A biometric key satisfies a call that needs only the device key. An unlock key only unlocks. */
  satisfies(needs) {
    return this.purpose === needs || (needs === 'device' && this.purpose === 'biometric');
  }

  /** @param {{by: string, at: string}} who */
  confirm({ by, at }) {
    if (this.status !== 'pending') throw new DeviceKeyError(`DeviceKey ${this.keyId} is ${this.status}, not pending`);
    if (typeof by !== 'string' || !by) throw new DeviceKeyError('DeviceKey confirm needs who confirmed it');
    return new DeviceKey({ ...this, status: 'active', confirmedAt: at, confirmedBy: by });
  }

  /** @param {{by: string, at: string, reason?: string}} who */
  revoke({ by, at, reason = 'revoked' }) {
    if (this.status === 'revoked') throw new DeviceKeyError(`DeviceKey ${this.keyId} is already revoked`);
    return new DeviceKey({ ...this, status: 'revoked', revokedAt: at, revokedBy: by ?? null, revokedReason: reason });
  }

  /** What a list shows: no key material. */
  summary() {
    return {
      deviceId: this.deviceId, keyId: this.keyId, purpose: this.purpose, status: this.status,
      securityLevel: this.attestation.securityLevel, userAuth: this.attestation.userAuth,
      enrolledAt: this.enrolledAt, confirmedAt: this.confirmedAt, confirmedBy: this.confirmedBy,
      revokedAt: this.revokedAt, revokedReason: this.revokedReason,
    };
  }
}

export default DeviceKey;
