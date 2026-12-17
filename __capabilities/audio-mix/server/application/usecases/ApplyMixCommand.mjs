/**
 * ApplyMixCommand — one change to one channel of a screen's mix, from the
 * screen itself (touch, keys), the phone, or the system.
 *
 * Steps are relative and always apply. An absolute level set that names a
 * revision older than the mix's still applies (last writer wins) and is
 * logged `audio-mix.stale-set`. Applied changes are published (`MixChanged`);
 * refusals are published as `MixRefused` and change nothing.
 *
 * A change that carries a `commandId` is applied once: a retry with the
 * same id for the same device within `DEDUPE_MS` answers the first result
 * and changes nothing (a phone retrying a step against an offline screen
 * must not move the dial twice).
 */
import { isMixOrigin } from '#shared/contracts/audio-mix/channels.mjs';
import { validateMixValue, MIX_REFUSAL_CODES } from '#shared/contracts/audio-mix/mixCommand.mjs';

export const DEDUPE_MS = 60_000;

export class ApplyMixCommand {
  #access;
  #publisher;
  #logger;
  /** `${deviceId}\n${commandId}` -> { result, at } */
  #seen = new Map();

  constructor({ access, publisher, logger = console }) {
    this.#access = access;
    this.#publisher = publisher;
    this.#logger = logger;
  }

  /**
   * @param {{deviceId: string, value: object, origin?: string, revision?: number}} input
   * @returns {Promise<{ok: true, appliedAs: object} | {ok: false, code: string}>}
   */
  #forget(now) {
    for (const [key, entry] of this.#seen) {
      if (now - entry.at > DEDUPE_MS) this.#seen.delete(key);
    }
  }

  async execute({ deviceId, value, origin = 'remote', revision, commandId }) {
    if (!isMixOrigin(origin) || validateMixValue(value).length) {
      return { ok: false, code: MIX_REFUSAL_CODES.INVALID_VALUE };
    }
    const key = typeof commandId === 'string' && commandId ? `${deviceId}\n${commandId}` : null;
    const outcome = await this.#access.withMix(deviceId, async ({ mix, settings }) => {
      if (key) {
        this.#forget(this.#access.now());
        const seen = this.#seen.get(key);
        if (seen) {
          this.#logger.info?.('audio-mix.duplicate-command', { deviceId, commandId, channel: value.channel, origin });
          return { result: { duplicate: seen.result } };
        }
      }
      const remember = (result) => { if (key) this.#seen.set(key, { result, at: this.#access.now() }); };
      if (value.level !== undefined && Number.isInteger(revision) && revision < mix.revision) {
        this.#logger.info?.('audio-mix.stale-set', { deviceId, channel: value.channel, level: value.level, revision, current: mix.revision, origin });
      }
      const applied = mix.apply(value, { origin, locks: settings.locks, step: settings.step, now: this.#access.now() });
      if (!applied.ok) {
        remember({ ok: false, code: applied.code });
        return { result: { refused: applied.code } };
      }
      remember({ ok: true, appliedAs: applied.appliedAs });
      return { result: { applied, view: await this.#access.viewOf(mix, settings) }, dirty: true };
    });
    if (outcome.ok === false) return outcome; // DEVICE_NOT_FOUND | NO_MIX
    if (outcome.duplicate) return outcome.duplicate;
    if (outcome.refused) {
      this.#publisher.refused({ deviceId, channel: value.channel ?? null, code: outcome.refused, origin });
      return { ok: false, code: outcome.refused };
    }
    this.#publisher.changed({ deviceId, view: outcome.view, change: outcome.applied.change });
    return { ok: true, appliedAs: outcome.applied.appliedAs };
  }
}

export default ApplyMixCommand;
