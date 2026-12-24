/**
 * What other owners may call on device trust (through public.mjs and the
 * composition root, never by importing a use case).
 *
 * @typedef {Object} DeviceProof
 * @property {string} keyId
 * @property {string} nonceId - the challenge's id
 * @property {string} signedAt - ISO-8601 with an offset
 * @property {string} signature - base64url DER ECDSA over the proof statement
 *
 * @typedef {Object} DeviceActor
 * @property {string} deviceId
 * @property {string|null} userId - the device's owner
 * @property {string} keyId
 * @property {boolean} biometric - signed with the biometric key
 *
 * @typedef {(input: {deviceId: string, context: string, subject: string,
 *   decision?: {decision?: string, terms?: unknown, message?: string}|null,
 *   proof: DeviceProof|null, needs?: 'device'|'biometric'|'unlock'})
 *   => Promise<{ok: true, actor: DeviceActor}|{ok: false, code: string}>} VerifyProof
 *
 * @typedef {(input: {deviceId: string, context: string, subject?: string|null, ttlMs?: number})
 *   => {ok: true, challenge: {id: string, nonce: string, expiresAt: string}}|{ok: false, code: string}} IssueProofChallenge
 *
 * @typedef {(deviceId: string, needs?: 'device'|'biometric'|'unlock') => Promise<boolean>} HasActiveKey
 *
 * @module device-trust/application/contracts/deviceProof
 */
export {};
