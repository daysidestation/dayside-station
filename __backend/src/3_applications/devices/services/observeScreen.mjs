/** Screen states kept between the start of a dispatch and the watchdog arming. */
const OBSERVED_STATE_LIMIT = 100;
export const UNWATCHED = Object.freeze({ claim: () => null, release: () => {} });

/**
 * Buffer `device-state:<deviceId>` from now until the outcome watchdog claims the subscription, or the dispatch ends
 * without one.
 */
export function observeScreen({ gateway, clock }, deviceId) {
  if (!gateway?.canObserveDeviceState?.()) return UNWATCHED;
  const seen = [];
  let forward = null;
  let done = false;
  const unsubscribe = gateway.subscribeDeviceState(deviceId, (payload) => {
    if (forward) { forward(payload); return; }
    seen.push({ payload, at: clock.now() });
    if (seen.length > OBSERVED_STATE_LIMIT) seen.shift();
  });
  return {
    /** Hand the subscription to `listener`; returns what was seen so far. */
    claim: (listener) => {
      if (done) return null;
      done = true;
      forward = listener;
      return { seen: seen.splice(0), unsubscribe };
    },
    release: () => {
      if (done) return;
      done = true;
      seen.length = 0;
      if (typeof unsubscribe === 'function') unsubscribe();
    },
  };
}
