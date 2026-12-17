/**
 * The screen side of a remote `config mix|volume` command (spec §6b).
 *
 * Receivers (screen framework, fitness cast receiver, the piano's
 * mix-only receiver) call `handleMixConfig` and ack by its outcome. It is
 * screen-scoped: it never needs a Player. With no `MixProvider` mounted the
 * answer is `UNSUPPORTED`, which lets a receiver keep its legacy volume path
 * until its app adopts the mix.
 */
import { validateMixValue, legacyVolumeToMix, pickMixValue, MIX_REFUSAL_CODES } from '../../../../shared/contracts/audio-mix/mixCommand.mjs';

/** Plain words for each refusal, for acks and status lines. */
export const MIX_REFUSAL_WORDS = Object.freeze({
  UNSUPPORTED: 'This screen has no sound mix',
  UNKNOWN_CHANNEL: 'No such sound channel',
  CHANNEL_NOT_DECLARED: 'This screen does not have that channel',
  MIX_LOCKED: 'Locked on this screen',
  INVALID_VALUE: 'Not a valid sound change',
});

let active = null;

/**
 * Register the mounted provider's controller (`{ apply(value, origin, { commandId }) }`).
 * @returns {() => void} release (a no-op once a newer controller registered)
 */
export function registerMixController(controller) {
  active = controller;
  return () => {
    if (active === controller) active = null;
  };
}

const refuse = (code, error) => ({ ok: false, code, error: error ?? MIX_REFUSAL_WORDS[code] ?? 'Sound change refused' });

/**
 * @param {{setting: string, value: any, commandId?: string}} command  the
 *   command's `commandId` is forwarded to the server write, so its dedupe
 *   recognises a phone retry of a command this screen already took.
 * @returns {Promise<{ok: true, appliedAs: object} | {ok: false, code: string, error: string}>}
 */
export async function handleMixConfig({ setting, value, commandId } = {}) {
  if (!active) return refuse(MIX_REFUSAL_CODES.UNSUPPORTED);
  let mixValue;
  if (setting === 'volume') {
    const n = Number(value);
    if (value === null || value === '' || typeof value === 'boolean' || !Number.isFinite(n) || n < 0 || n > 100) {
      return refuse(MIX_REFUSAL_CODES.INVALID_VALUE, 'volume: number 0..100');
    }
    mixValue = legacyVolumeToMix(n);
  } else if (setting === 'mix') {
    const errors = validateMixValue(value);
    if (errors.length) return refuse(MIX_REFUSAL_CODES.INVALID_VALUE, errors.join('; '));
    mixValue = pickMixValue(value);
  } else {
    return refuse(MIX_REFUSAL_CODES.UNSUPPORTED);
  }
  try {
    const opts = typeof commandId === 'string' && commandId && commandId.length <= 128 ? { commandId } : {};
    const ack = await active.apply(mixValue, 'remote', opts);
    if (ack?.ok) return { ok: true, appliedAs: ack.appliedAs };
    return refuse(ack?.code ?? MIX_REFUSAL_CODES.INVALID_VALUE);
  } catch (err) {
    // The screen failed, the command was fine: not a refusal of its value.
    return { ok: false, code: 'COMMAND_FAILED', error: `The screen could not change its sound: ${String(err?.message ?? err)}` };
  }
}
