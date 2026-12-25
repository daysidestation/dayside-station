/**
 * VerifyDeviceProof: does this proof show that the device's confirmed key signed
 * this decision, once, just now? The checks of spec 7.3, in order:
 *
 *   device    is not marked lost (DEVICE_LOST)
 *   key       exists (KEY_UNKNOWN), belongs to the device (KEY_WRONG_DEVICE), is
 *             active (KEY_NOT_ACTIVE), and meets `needs` (KEY_PURPOSE; a biometric
 *             key meets `device`)
 *   nonce     exists (NONCE_UNKNOWN), is consumed now and was not before
 *             (NONCE_USED), matches device, context and subject (NONCE_MISMATCH),
 *             is unexpired (NONCE_EXPIRED)
 *   signedAt  within 120 s of now (SIGNED_AT_SKEW)
 *   signature over the rebuilt statement (SIGNATURE_INVALID)
 *
 * The nonce is consumed before the signature is checked, so a wrong signature
 * spends it. Answers `{ok: true, actor: {deviceId, userId, keyId, biometric}}`
 * or `{ok: false, code}`. Logs `device-trust.proof` with the outcome; never the
 * signature or the nonce.
 *
 * @module device-trust/application/usecases/VerifyDeviceProof
 */
import { buildProofStatement, decisionDigest, PROOF_CONTEXTS } from '../../domain/ProofStatement.mjs';
import { signedAtFresh } from '../../domain/ProofPolicy.mjs';

const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const NONCE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{16,200}$/;
const SIGNED_AT = /^[0-9T:.+\-Z]{20,40}$/;

export class VerifyDeviceProof {
  #keys; #challenges; #signatures; #directory; #clock; #logger;

  constructor({ keys, challenges, signatures, directory, clock, logger = null }) {
    if (!keys || !challenges || !signatures || !directory || !clock) {
      throw new TypeError('VerifyDeviceProof requires keys, challenges, signatures, directory and clock');
    }
    this.#keys = keys; this.#challenges = challenges; this.#signatures = signatures;
    this.#directory = directory; this.#clock = clock; this.#logger = logger;
  }

  /**
   * @param {Object} input
   * @param {string} input.deviceId
   * @param {string} input.context - one of PROOF_CONTEXTS
   * @param {string} input.subject - the request, tap, notification or challenge id
   * @param {{decision?: string, terms?: unknown, message?: string}|null} [input.decision]
   * @param {{keyId: string, nonceId: string, signedAt: string, signature: string}|null} input.proof
   * @param {'device'|'biometric'|'unlock'} [input.needs]
   */
  async execute({ deviceId, context, subject, decision = null, proof, needs = 'device' }) {
    const outcome = await this.#check({ deviceId, context, subject, decision, proof, needs });
    this.#logger?.[outcome.ok ? 'info' : 'warn']?.('device-trust.proof', {
      deviceId, context, subject, ok: outcome.ok, code: outcome.ok ? null : outcome.code,
    });
    return outcome;
  }

  async #check({ deviceId, context, subject, decision, proof, needs }) {
    if (!proof || typeof proof !== 'object') return { ok: false, code: 'PROOF_MISSING' };
    if (this.#keys.lost(deviceId)) return { ok: false, code: 'DEVICE_LOST' };
    if (!PROOF_CONTEXTS.includes(context) || typeof subject !== 'string' || !subject
      || !KEY_ID.test(proof.keyId ?? '') || !NONCE_ID.test(proof.nonceId ?? '')
      || !SIGNED_AT.test(proof.signedAt ?? '') || !SIGNATURE.test(proof.signature ?? '')) {
      return { ok: false, code: 'PROOF_MALFORMED' };
    }

    const key = await this.#keys.get(deviceId, proof.keyId);
    if (!key) {
      const elsewhere = (await this.#keys.list(null)).some((k) => k.keyId === proof.keyId);
      return { ok: false, code: elsewhere ? 'KEY_WRONG_DEVICE' : 'KEY_UNKNOWN' };
    }
    if (!key.active) return { ok: false, code: 'KEY_NOT_ACTIVE' };
    // Admin's lock and its key belong to each other, whatever the caller asked for.
    if (!key.satisfies(needs) || (context === 'admin:unlock') !== (key.purpose === 'unlock')) return { ok: false, code: 'KEY_PURPOSE' };

    const nowMs = this.#clock.nowMs();
    const consumed = this.#challenges.consume(proof.nonceId);
    if (!consumed) return { ok: false, code: 'NONCE_UNKNOWN' };
    if (consumed.used) return { ok: false, code: 'NONCE_USED' };
    const challenge = consumed.challenge;
    if (challenge.deviceId !== deviceId || challenge.context !== context || (challenge.subject ?? challenge.id) !== subject) {
      return { ok: false, code: 'NONCE_MISMATCH' };
    }
    if (challenge.expiresAtMs <= nowMs) return { ok: false, code: 'NONCE_EXPIRED' };
    if (!signedAtFresh(proof.signedAt, nowMs)) return { ok: false, code: 'SIGNED_AT_SKEW' };

    let text;
    try {
      text = buildProofStatement({
        deviceId, keyId: key.keyId, context, subject,
        digest: decisionDigest(decision), nonce: challenge.nonce, signedAt: proof.signedAt,
      });
    } catch {
      return { ok: false, code: 'PROOF_MALFORMED' };
    }
    if (!this.#signatures.verify({ publicKeySpki: key.publicKeySpki, text, signature: proof.signature })) {
      return { ok: false, code: 'SIGNATURE_INVALID' };
    }
    return {
      ok: true,
      actor: { deviceId, userId: this.#directory.ownerOf(deviceId), keyId: key.keyId, biometric: key.purpose === 'biometric' },
    };
  }
}

export default VerifyDeviceProof;
