/**
 * Which transport carries a push: the DaysideStation Android app when one of the
 * recipient's devices holds a connection and said hello recently, otherwise the
 * Home Assistant companion app. Pure; the caller supplies the clock.
 *
 * "Recently" is per device: each hello names how often the device says hello
 * (`helloEverySec`: 30 in the foreground, 240 in the background), and the device
 * stays fresh for two and a half of those intervals, never more than 900 s. A phone
 * saving battery (`economy: true`) stretches its background hello to 15 min and
 * stays fresh for two and a half of those, at most 2250 s.
 *
 * A push the recipient can answer (Approve/Deny, a quick reply) goes through
 * Home Assistant on this route: the inbox token that authenticates a hello must
 * not approve anything. Approval cards do not take this route at all: the
 * approvals service sends each one to a single app device
 * (`deliveryRequired: 'push-android'`) with a nonce that device signs its
 * decision against, and never to Home Assistant.
 */
export const DEFAULT_HELLO_EVERY_SEC = 30;
export const MAX_FRESH_MS = 900_000;
/** A phone saving battery says hello every 15 min: two and a half of those. */
export const MAX_ECONOMY_FRESH_MS = 2_250_000;

/** A hello's interval as a whole number of seconds in 5..900; anything else reads as 30. */
export function normalizeHelloEverySec(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_HELLO_EVERY_SEC;
  return Math.min(900, Math.max(5, Math.round(value)));
}

/** How long a device stays fresh after a hello: 2.5 × its interval, at most 900 s (2250 s saving battery). */
export function helloFreshMs(helloEverySec, { economy = false } = {}) {
  return Math.min(economy === true ? MAX_ECONOMY_FRESH_MS : MAX_FRESH_MS, normalizeHelloEverySec(helloEverySec) * 2500);
}

export function isFreshDevice(device, nowMs) {
  if (!device?.connectionId || !Number.isFinite(device.lastSeenMs)) return false;
  const freshMs = Number.isFinite(device.freshMs) ? device.freshMs : helloFreshMs(device.helloEverySec);
  return nowMs - device.lastSeenMs <= freshMs;
}

/** 'android' when any of the recipient's devices is fresh and nothing in the push is answerable, else 'ha'. */
export function choosePushTransport({ devices = [], nowMs, answerable = false }) {
  if (answerable) return 'ha';
  return (devices || []).some(d => isFreshDevice(d, nowMs)) ? 'android' : 'ha';
}
