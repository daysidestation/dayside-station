/**
 * EnrollDeviceKey: a device offers a new Keystore key with its attestation chain,
 * against an enrollment challenge it asked for. A key that passes every check of
 * spec 7.2 is stored `pending`; only the owner makes it active (ConfirmDeviceKey).
 * The owner is told of each pending key.
 *
 * Answers `{ok: true, status: 'pending', key}`, or `{ok: false, code, reason?}`
 * with code INVALID_REQUEST, ATTESTATION_INVALID or KEY_EXISTS.
 *
 * @module device-trust/application/usecases/EnrollDeviceKey
 */
import { DeviceKey, KEY_PURPOSES } from '../../domain/DeviceKey.mjs';
import { attestationRefusal, normalizeSignerDigest, userAuthLabel } from '../../domain/ProofPolicy.mjs';

const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64URL = /^[A-Za-z0-9_-]{40,600}$/;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;
const MAX_CHAIN = 10;
const MAX_CERT_CHARS = 16 * 1024;

export class EnrollDeviceKey {
  #keys; #challenges; #attestation; #policy; #directory; #notifier; #clock; #logger;

  constructor({ keys, challenges, attestation, policy, directory, notifier = null, clock, logger = null }) {
    if (!keys || !challenges || !attestation || !policy || !directory || !clock) {
      throw new TypeError('EnrollDeviceKey requires keys, challenges, attestation, policy, directory and clock');
    }
    this.#keys = keys; this.#challenges = challenges; this.#attestation = attestation;
    this.#policy = policy; this.#directory = directory; this.#notifier = notifier;
    this.#clock = clock; this.#logger = logger;
  }

  /**
   * @param {{deviceId: string, keyId: string, purpose: string, challengeId: string, publicKey: string, attestationChain: string[]}} input
   */
  async execute({ deviceId, keyId, purpose, challengeId, publicKey, attestationChain }) {
    if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) return this.#invalid(deviceId, 'keyId must be 1-64 of A-Z a-z 0-9 . _ -');
    if (!KEY_PURPOSES.includes(purpose)) return this.#invalid(deviceId, 'purpose must be device, biometric or unlock');
    if (typeof challengeId !== 'string' || !challengeId) return this.#invalid(deviceId, 'challengeId is required');
    if (typeof publicKey !== 'string' || !BASE64URL.test(publicKey)) return this.#invalid(deviceId, 'publicKey must be base64url SPKI');
    if (!Array.isArray(attestationChain) || attestationChain.length < 2 || attestationChain.length > MAX_CHAIN
      || !attestationChain.every((c) => typeof c === 'string' && c.length <= MAX_CERT_CHARS && BASE64.test(c))) {
      return this.#invalid(deviceId, `attestationChain must be 2-${MAX_CHAIN} base64 certificates`);
    }

    const nowMs = this.#clock.nowMs();
    const consumed = this.#challenges.consume(challengeId);
    const challenge = consumed?.challenge;
    if (!challenge || challenge.deviceId !== deviceId || challenge.context !== 'enroll') return this.#refused(deviceId, keyId, 'challenge_unknown');
    if (consumed.used) return this.#refused(deviceId, keyId, 'challenge_used');
    if (challenge.expiresAtMs <= nowMs) return this.#refused(deviceId, keyId, 'challenge_expired');

    const existing = await this.#keys.list(deviceId);
    if (existing.some((k) => k.keyId === keyId || k.publicKeySpki === publicKey)) {
      this.#logger?.warn?.('device-trust.key.exists', { deviceId, keyId });
      return { ok: false, code: 'KEY_EXISTS' };
    }

    const verified = await this.#attestation.verify(attestationChain);
    if (!verified?.ok) return this.#refused(deviceId, keyId, verified?.reason || 'chain_invalid');
    const config = this.#policy.read();
    const refusal = attestationRefusal(verified.facts, {
      publicKeySpki: publicKey, nonce: challenge.nonce, purpose,
      allowedPackages: config.allowedPackages, allowedSigners: config.allowedSigners,
    });
    if (refusal) return this.#refused(deviceId, keyId, refusal);

    const facts = verified.facts;
    const allowedSigners = new Set(config.allowedSigners.map(normalizeSignerDigest));
    const key = new DeviceKey({
      deviceId, keyId, purpose, publicKeySpki: publicKey, status: 'pending',
      attestation: {
        securityLevel: facts.attestationSecurityLevel,
        verifiedBoot: facts.verifiedBootState,
        packageName: facts.packageNames.find((name) => config.allowedPackages.includes(name)) ?? '',
        signerDigest: facts.signerDigests.map(normalizeSignerDigest).find((d) => allowedSigners.has(d)) ?? '',
        userAuth: userAuthLabel(facts),
      },
      enrolledAt: new Date(nowMs).toISOString(),
    });
    await this.#keys.saveAll([key]);
    this.#logger?.info?.('device-trust.key.enrolled', {
      deviceId, keyId, purpose, securityLevel: key.attestation.securityLevel, status: 'pending',
    });
    try {
      await this.#notifier?.notifyPending({ deviceId, keyId, purpose, owner: this.#directory.ownerOf(deviceId) });
    } catch (error) {
      this.#logger?.warn?.('device-trust.key.notify-failed', { deviceId, keyId, error: error?.message });
    }
    return { ok: true, status: 'pending', key: key.summary() };
  }

  #invalid(deviceId, message) {
    this.#logger?.warn?.('device-trust.key.invalid-request', { deviceId, message });
    return { ok: false, code: 'INVALID_REQUEST', message };
  }

  #refused(deviceId, keyId, reason) {
    this.#logger?.warn?.('device-trust.key.refused', { deviceId, keyId, reason });
    return { ok: false, code: 'ATTESTATION_INVALID', reason };
  }
}

export default EnrollDeviceKey;
