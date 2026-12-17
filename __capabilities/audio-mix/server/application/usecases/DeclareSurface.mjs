/**
 * DeclareSurface — the running app tells the server which channels it has
 * (Master is implicit). The view and the advertisement then report exactly
 * those; levels of channels no longer declared are kept, not reported.
 * Invalid channel ids are dropped with a warning. Saved and published only
 * when the declaration actually changes (every screen boot declares).
 */
import { isMixChannel } from '#shared/contracts/audio-mix/channels.mjs';

export class DeclareSurface {
  #access;
  #publisher;
  #logger;

  constructor({ access, publisher, logger = console }) {
    this.#access = access;
    this.#publisher = publisher;
    this.#logger = logger;
  }

  /** @returns {Promise<{ok: true, view: object} | {ok: false, code: 'DEVICE_NOT_FOUND'}>} */
  async execute({ deviceId, app, channels = [] }) {
    const list = Array.isArray(channels) ? channels : [];
    const dropped = list.filter((c) => !isMixChannel(c));
    const outcome = await this.#access.withMix(deviceId, async ({ mix, settings }) => {
      if (dropped.length) this.#logger.warn?.('audio-mix.declare.dropped', { deviceId, app, dropped });
      const changed = mix.declare({ app, channels: list, now: this.#access.now() });
      const view = await this.#access.viewOf(mix, settings);
      return { result: { ok: true, view, changed }, dirty: changed };
    }, { create: true }); // a declared surface is what gives an unconfigured device its mix
    if (outcome.ok === false) return outcome;
    if (outcome.changed) {
      this.#logger.info?.('audio-mix.declared', { deviceId, app, channels: outcome.view.advertisement.channels });
      this.#publisher.changed({
        deviceId,
        view: outcome.view,
        change: { deviceId, channel: null, origin: 'system', revision: outcome.view.revision },
      });
    }
    return { ok: true, view: outcome.view };
  }
}

export default DeclareSurface;
