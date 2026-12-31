/**
 * @typedef {{callId: string}} Call
 * @typedef {{role: 'phone'|'tv', peerId: string}} End
 * @typedef {object} CallMedia
 * @property {(call: Call) => 'ready'|{code: string}|Promise<'ready'|{code: string}>} prepare
 * @property {(call: Call, end: End) => {access: unknown}|null} admit Null uses the call's signaling.
 * @property {(call: Call, end: End) => 'revoked'|'not_supported'} revoke
 * @property {(call: Call) => 'ended'} end Idempotent, including after failed preparation.
 */
export {};

/** @param {CallMedia} media */
export function validateCallMedia(media) {
  for (const operation of ['prepare', 'admit', 'revoke', 'end']) {
    if (typeof media[operation] !== 'function') {
      throw new TypeError(`CallMedia requires ${operation}`);
    }
  }
}
