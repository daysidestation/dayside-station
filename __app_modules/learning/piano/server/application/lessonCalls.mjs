/** How a piano takes a teacher's call: it opens by itself, waits for someone to press Answer, or takes none. */
export const LESSON_CALL_ANSWERS = Object.freeze(['drop-in', 'ask', 'off']);
const RING_EVERY_MS = 2_000;
/** A dark tablet wakes and reconnects within this. */
const OPEN_WITHIN_MS = 30_000;
/** The caller's request stays open while it rings, and a proxy closes one after a minute. */
const ANSWER_WITHIN_MS = 45_000;

/** The pianos of the house with a tablet, from the piano settings (`lessonCalls`, shared or per piano). */
export function lessonCallPianos(config) {
  const shared = config ?? {};
  const pianos = Object.values(shared.pianos ?? {});
  const rows = (pianos.length ? pianos : [{}]).map(piano => ({
    deviceId: piano?.screensaver?.deviceId ?? shared.screensaver?.deviceId ?? null,
    label: piano?.label ?? null,
    answer: piano?.lessonCalls ?? shared.lessonCalls ?? 'ask',
  }));
  // A setting nobody knows never opens a microphone.
  return rows.filter((row, index) => row.deviceId && rows.findIndex(other => other.deviceId === row.deviceId) === index)
    .map(row => ({ ...row, answer: LESSON_CALL_ANSWERS.includes(row.answer) ? row.answer : 'off' }));
}

/**
 * The call itself. The piano page is already open and is not reloaded: it is told that a teacher is calling, again
 * and again, because a tablet whose screen was dark hears nothing until it has reconnected.
 */
export function lessonCallKind({ announce, wakeScreen, wait, logger }) {
  return Object.freeze({
    holdsVolume: false,
    async ring({ deviceId, callId, detail, answered, over }) {
      const limit = detail.answer === 'drop-in' ? OPEN_WITHIN_MS : ANSWER_WITHIN_MS;
      // The page answers from a lit screen, but a screen that will not light must not stop the voice.
      void Promise.resolve().then(() => wakeScreen(deviceId))
        .catch(error => logger?.warn?.('piano.lesson-call.wake-failed', { deviceId, reason: error.message }));
      for (let waited = 0; waited < limit; waited += RING_EVERY_MS) {
        if (over()) return { ok: false, error: 'ended' };
        if (answered()) return { ok: true };
        announce(deviceId, { type: 'lesson-call', callId, name: detail.name, answer: detail.answer });
        await wait(RING_EVERY_MS);
      }
      return answered() ? { ok: true } : { ok: false, error: 'no_answer' };
    },
  });
}
