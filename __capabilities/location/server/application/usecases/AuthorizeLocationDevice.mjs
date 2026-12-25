/**
 * AuthorizeLocationDevice: may this phone send (or read) location for this user?
 *
 * A phone names itself (`fleet:<key>`), presents its own token and names the
 * user. The checks run in this order, so each answer says what to fix:
 *   1. No device named and no token: 401 (not a phone request at all).
 *   2. A device with no location binding (an emulator, a kiosk), or a token with
 *      no device: 403. Emulator builds never write production.
 *   3. A bound device whose token is missing or wrong: 401.
 *   4. A user the device is not bound to: 403.
 *
 * @module location/application/usecases/AuthorizeLocationDevice
 */

const FLEET_ID = /^fleet:([A-Za-z0-9._-]{1,96})$/;

export class AuthorizeLocationDevice {
  #authorizer; #logger;

  /**
   * @param {Object} deps
   * @param {import('../ports/IDeviceAuthorizer.mjs').IDeviceAuthorizer} deps.authorizer
   * @param {Object} [deps.logger]
   */
  constructor({ authorizer, logger = console }) {
    if (!authorizer) throw new TypeError('AuthorizeLocationDevice requires authorizer');
    this.#authorizer = authorizer; this.#logger = logger;
  }

  /**
   * @param {{device: string|null, token: string|null, user: string|null}} request
   *   device: the caller's device id (`fleet:<key>`); token: the bearer token
   * @returns {{ok: true, deviceKey: string, user: string}
   *   | {ok: false, status: 401|403, error: 'device_token_invalid'|'device_not_allowed', reason: string}}
   */
  execute({ device, token, user }) {
    const deviceKey = FLEET_ID.exec(String(device ?? ''))?.[1] ?? null;
    const presented = typeof token === 'string' && token ? token : null;
    if (!deviceKey) {
      return presented
        ? this.#deny(403, 'device_not_allowed', 'not_a_household_device', { user })
        : this.#deny(401, 'device_token_invalid', 'no_token', { user });
    }
    let users = null;
    try {
      users = this.#authorizer.boundUsers(deviceKey);
    } catch {
      users = null;
    }
    if (!Array.isArray(users) || users.length === 0) {
      return this.#deny(403, 'device_not_allowed', 'no_location_binding', { deviceKey, user });
    }
    let verdict = 'no_token';
    if (presented) {
      try {
        verdict = this.#authorizer.verifyToken(deviceKey, presented);
      } catch {
        verdict = 'check_failed';
      }
    }
    if (verdict === 'device_lost') return this.#deny(403, 'device_lost', 'device_lost', { deviceKey, user });
    if (verdict !== true) {
      return this.#deny(401, 'device_token_invalid', typeof verdict === 'string' ? verdict : 'wrong_token', { deviceKey, user });
    }
    if (typeof user !== 'string' || !users.includes(user)) {
      return this.#deny(403, 'device_not_allowed', 'user_not_bound', { deviceKey, user });
    }
    return { ok: true, deviceKey, user };
  }

  #deny(status, error, reason, context) {
    this.#logger.warn?.('location.device.refused', { status, reason, ...context });
    return { ok: false, status, error, reason };
  }
}

export default AuthorizeLocationDevice;
