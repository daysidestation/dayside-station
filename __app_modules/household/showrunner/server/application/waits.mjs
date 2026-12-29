const POLL_MS = 250;

/**
 * Asks `test` again and again until it answers, the time is up, or the tap is
 * called off. Resolves to the answer, or null. The clock is the caller's port.
 */
export async function waitFor(clock, test, milliseconds, signal = null) {
  const end = clock.now() + milliseconds;
  for (;;) {
    if (signal?.cancelled) return null;
    const answer = await test();
    if (answer) return answer;
    if (clock.now() >= end) return null;
    await clock.wait(POLL_MS);
  }
}

/** Follows a promise without waiting on it: `state.value` or `state.error` once it settles, at `state.settledAt`. */
export function follow(promise, clock) {
  const state = { settled: false, settledAt: 0, value: null, error: null };
  Promise.resolve(promise).then(
    (value) => { Object.assign(state, { settled: true, settledAt: clock.now(), value }); },
    (error) => { Object.assign(state, { settled: true, settledAt: clock.now(), error }); },
  );
  return state;
}

/** Recheck grants after waiting on a device. Callers also check cancellation
 * synchronously at the write, including a changed generation or endpoint. */
export async function mayDispatch(signal) {
  return !signal?.cancelled && (!signal?.authorized || await signal.authorized());
}
