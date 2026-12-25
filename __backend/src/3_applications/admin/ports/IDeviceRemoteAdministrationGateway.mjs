/**
 * Transport-neutral boundary for administering a registered remote device.
 *
 * The application layer deals in semantic operations. Vendor commands,
 * credentials, addresses, and response formats remain behind this port.
 */
export class IDeviceRemoteAdministrationGateway {
  /**
   * `{ provider, device, summary, details, actions? }`. `actions`, when given, is the list
   * of action names this device can carry out; the console offers only those. Leave it out
   * (or null) when the device does not say, and every action stays offered.
   */
  async readStatus(_deviceId) { throw new Error('Not implemented'); }
  /**
   * What the device says about its own lock, read only: `{ answer }` with the device's words (null when it
   * answered something unreadable), or `{ failure }`: 'silent' (no answer), 'refused' (our key), 'missing'
   * (its build cannot say) or 'not-set-up' (no address or key here).
   */
  async readLockdown(_deviceId) { throw new Error('Not implemented'); }
  async captureScreenshot(_deviceId) { throw new Error('Not implemented'); }
  async executeAction(_deviceId, _action, _params) { throw new Error('Not implemented'); }
  async writeSetting(_deviceId, _key, _value) { throw new Error('Not implemented'); }
  /**
   * Settings as the device itself describes them: `[{ key, type, value }]`
   * with `type` one of `string`, `boolean`, `integer`, `number`, or the device's own word
   * for anything else.
   */
  async readTypedSettings(_deviceId) { throw new Error('Not implemented'); }

  /**
   * The device's session: the one experience it is unlocked for.
   * @returns {Promise<{active: boolean, session: ?{rev: number, for: string,
   *   experience: {kind: string, ref: string, title: string}, durationMs: number,
   *   remainingMs: ?number, startedAt: ?string, reason: string}}>}
   */
  async readSession(_deviceId) { throw new Error('Not implemented'); }

  /**
   * Unlock one experience for one person. The caller has validated the
   * session and assigned its `rev`.
   * @param {{rev: number, for: string, experience: {kind: string, ref: string, title: string},
   *   durationMs: number, reason: string}} _session
   * @returns {Promise<object|null>} the session as the device reports it, or null
   */
  async startSession(_deviceId, _session) { throw new Error('Not implemented'); }

  /** End the session; `rev` is newer than the start it ends. */
  async endSession(_deviceId, _end) { throw new Error('Not implemented'); }
}

export default IDeviceRemoteAdministrationGateway;
