const RING_EVERY_MS = 2_000;
/** A dark screen wakes and reconnects within this. */
const OPEN_WITHIN_MS = 30_000;
/** The caller's request stays open while it rings, and a proxy closes one after a minute. */
const ANSWER_WITHIN_MS = 45_000;
/** An open page on a lit screen answers well within this. */
const ASK_AGAIN_MS = 500;

/**
 * A call to a page that is already open and is not reloaded: it is told that someone is calling, again and again,
 * because a page whose screen was dark hears nothing until it has reconnected. `type` names the message.
 * With `within`, it only asks for that long whether a page is there: the screen is not lit for it.
 */
export function pageCallKind({ type, announce, wakeScreen, wait, logger }) {
  return Object.freeze({
    holdsVolume: false,
    async ring({ deviceId, callId, detail, answered, over, within }) {
      const limit = within ?? (detail.answer === 'drop-in' ? OPEN_WITHIN_MS : ANSWER_WITHIN_MS);
      const every = within ? ASK_AGAIN_MS : RING_EVERY_MS;
      // The page answers from a lit screen, but a screen that will not light must not stop the voice.
      if (!within) void Promise.resolve().then(() => wakeScreen(deviceId))
        .catch(error => logger?.warn?.('call.wake-failed', { type, deviceId, reason: error.message }));
      for (let waited = 0; waited < limit; waited += every) {
        if (over()) return { ok: false, error: 'ended' };
        if (answered()) return { ok: true };
        announce(deviceId, { type, callId, name: detail.name, answer: detail.answer });
        await wait(every);
      }
      return answered() ? { ok: true } : { ok: false, error: 'no_answer' };
    },
  });
}
