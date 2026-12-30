/** How a piano takes a teacher's call: it opens by itself, waits for someone to press Answer, or takes none. */
export const LESSON_CALL_ANSWERS = Object.freeze(['drop-in', 'ask', 'off']);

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
