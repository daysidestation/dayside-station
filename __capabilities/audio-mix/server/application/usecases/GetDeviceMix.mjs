/**
 * GetDeviceMix — a screen's mix as the screen and the phone read it.
 * The first read of a configured device seeds its mix from the effective
 * defaults and keeps it.
 */
export class GetDeviceMix {
  #access;

  constructor({ access }) {
    this.#access = access;
  }

  /** @returns {Promise<{ok: true, view: object} | {ok: false, code: 'DEVICE_NOT_FOUND'|'NO_MIX'}>} */
  async execute({ deviceId }) {
    return this.#access.withMix(deviceId, async ({ mix, settings }) => ({
      result: { ok: true, view: await this.#access.viewOf(mix, settings) },
    }));
  }
}

export default GetDeviceMix;
