/**
 * ApplyMixCommand — one change to one channel of a screen's mix, from the
 * screen itself (touch, keys), the phone, or the system.
 *
 * Steps are relative and always apply. An absolute level set that names a
 * revision older than the mix's still applies (last writer wins) and is
 * logged `audio-mix.stale-set`. Applied changes are published (`MixChanged`);
 * refusals are published as `MixRefused` and change nothing.
 */
import { isMixOrigin } from '#shared/contracts/audio-mix/channels.mjs';
import { validateMixValue, MIX_REFUSAL_CODES } from '#shared/contracts/audio-mix/mixCommand.mjs';

export class ApplyMixCommand {
  #access;
  #publisher;
  #logger;

  constructor({ access, publisher, logger = console }) {
    this.#access = access;
    this.#publisher = publisher;
    this.#logger = logger;
  }

  /**
   * @param {{deviceId: string, value: object, origin?: string, revision?: number}} input
   * @returns {Promise<{ok: true, appliedAs: object} | {ok: false, code: string}>}
   */
  async execute({ deviceId, value, origin = 'remote', revision }) {
    if (!isMixOrigin(origin) || validateMixValue(value).length) {
      return { ok: false, code: MIX_REFUSAL_CODES.INVALID_VALUE };
    }
    const outcome = await this.#access.withMix(deviceId, async ({ mix, settings }) => {
      if (value.level !== undefined && Number.isInteger(revision) && revision < mix.revision) {
        this.#logger.info?.('audio-mix.stale-set', { deviceId, channel: value.channel, level: value.level, revision, current: mix.revision, origin });
      }
      const applied = mix.apply(value, { origin, locks: settings.locks, step: settings.step, now: this.#access.now() });
      if (!applied.ok) return { result: { refused: applied.code } };
      return { result: { applied, view: await this.#access.viewOf(mix, settings) }, dirty: true };
    });
    if (outcome.ok === false) return outcome; // DEVICE_NOT_FOUND
    if (outcome.refused) {
      this.#publisher.refused({ deviceId, channel: value.channel ?? null, code: outcome.refused, origin });
      return { ok: false, code: outcome.refused };
    }
    this.#publisher.changed({ deviceId, view: outcome.view, change: outcome.applied.change });
    return { ok: true, appliedAs: outcome.applied.appliedAs };
  }
}

export default ApplyMixCommand;
