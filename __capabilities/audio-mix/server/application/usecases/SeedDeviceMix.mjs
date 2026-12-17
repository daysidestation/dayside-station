/**
 * SeedDeviceMix — the one-time import of a screen's browser-stored levels
 * (origin `migration`, no toast) and its per-content levels as household
 * content trims. A mix already migrated imports nothing (`seeded: false`);
 * content trims never overwrite a selector already present.
 */
export class SeedDeviceMix {
  #access;
  #publisher;
  #logger;

  constructor({ access, publisher, logger = console }) {
    this.#access = access;
    this.#publisher = publisher;
    this.#logger = logger;
  }

  /** @returns {Promise<{ok: true, seeded: boolean, view: object} | {ok: false, code: 'DEVICE_NOT_FOUND'|'NO_MIX'}>} */
  async execute({ deviceId, channels = {}, contentTrims = {} }) {
    const outcome = await this.#access.withMix(deviceId, async ({ mix, settings }) => {
      if (mix.migrated) {
        return { result: { ok: true, seeded: false, view: await this.#access.viewOf(mix, settings) } };
      }
      const { added } = await this.#access.mergeContentTrims(contentTrims);
      mix.importLegacy({ channels, now: this.#access.now() });
      this.#logger.info?.('audio-mix.imported', { deviceId, channels: Object.keys(channels ?? {}), contentTrimsAdded: added, revision: mix.revision });
      return { result: { ok: true, seeded: true, view: await this.#access.viewOf(mix, settings) }, dirty: true };
    });
    if (outcome.ok && outcome.seeded) {
      this.#publisher.changed({
        deviceId,
        view: outcome.view,
        change: { deviceId, channel: null, origin: 'migration', revision: outcome.view.revision },
      });
    }
    return outcome;
  }
}

export default SeedDeviceMix;
