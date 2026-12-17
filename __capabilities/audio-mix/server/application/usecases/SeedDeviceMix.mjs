/**
 * SeedDeviceMix — the import of a screen's browser-stored levels (origin
 * `migration`, no toast) and its per-content levels as household content
 * trims.
 *
 * Once per import version. The first import sets the channels it carries and
 * adds content trims for selectors not yet present. A mix imported by an
 * older version takes a newer version once more, as a repair: a channel or a
 * content trim is replaced only while it still holds what the older import
 * wrote (`replaces`, plus what the mix recorded itself), so whatever a person
 * changed since is kept. A request with no version is version 1; a mix
 * already at that version or newer imports nothing (`seeded: false`).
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

  /**
   * @param {{deviceId: string, channels?: object, contentTrims?: object, version?: number,
   *   replaces?: {channels?: Record<string, object[]>, contentTrims?: Record<string, number[]>}}} args
   * @returns {Promise<{ok: true, seeded: boolean, view: object} | {ok: false, code: 'DEVICE_NOT_FOUND'|'NO_MIX'}>}
   */
  async execute({ deviceId, channels = {}, contentTrims = {}, version = 1, replaces = {} }) {
    const v = Number.isInteger(version) && version >= 1 ? version : 1;
    const outcome = await this.#access.withMix(deviceId, async ({ mix, settings }) => {
      const previousVersion = mix.importVersion;
      if (mix.migrated && previousVersion >= v) {
        return { result: { ok: true, seeded: false, view: await this.#access.viewOf(mix, settings) } };
      }
      const trimReplaces = replaces?.contentTrims && typeof replaces.contentTrims === 'object' ? replaces.contentTrims : {};
      const merged = await this.#access.mergeContentTrims(contentTrims, { replaces: trimReplaces });
      const { written, kept } = mix.importLegacy({ channels, now: this.#access.now(), version: v, replaces: replaces?.channels ?? {} });
      this.#logger.info?.('audio-mix.imported', {
        deviceId, version: v, previousVersion,
        channels: Object.keys(channels ?? {}), channelsWritten: written, channelsKept: kept,
        contentTrimsAdded: merged.added ?? 0, contentTrimsReplaced: merged.replaced ?? 0, contentTrimsRemoved: merged.removed ?? 0,
        revision: mix.revision,
      });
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
