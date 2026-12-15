/**
 * AuthorizeDeviceCaller: is this HTTP caller the device it names? It must name
 * the device in X-Dayside-Device (`fleet:<id>`, the same id as the route's) and
 * carry that device's inbox token as its bearer. The token only identifies the
 * device; it never approves anything (spec 9).
 *
 * @module device-trust/application/usecases/AuthorizeDeviceCaller
 */
const DEVICE_ID = /^[A-Za-z0-9._-]{1,96}$/;

export class AuthorizeDeviceCaller {
  #directory; #logger;

  constructor({ directory, logger = null }) {
    if (!directory) throw new TypeError('AuthorizeDeviceCaller requires directory');
    this.#directory = directory;
    this.#logger = logger;
  }

  /**
   * @param {{deviceId: string, deviceHeader: string|null, token: string|null}} input
   * @returns {{ok: true}|{ok: false, code: string}}
   */
  execute({ deviceId, deviceHeader, token }) {
    if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) return { ok: false, code: 'device_invalid' };
    if (deviceHeader !== `fleet:${deviceId}`) return this.#refuse(deviceId, 'device_header_mismatch');
    if (typeof token !== 'string' || !token) return this.#refuse(deviceId, 'no_token');
    let checked;
    try {
      checked = this.#directory.checkToken(deviceId, token);
    } catch {
      checked = 'token_check_failed';
    }
    return checked === true ? { ok: true } : this.#refuse(deviceId, typeof checked === 'string' ? checked : 'wrong_token');
  }

  #refuse(deviceId, code) {
    this.#logger?.warn?.('device-trust.caller.refused', { deviceId, code });
    return { ok: false, code };
  }
}

export default AuthorizeDeviceCaller;
