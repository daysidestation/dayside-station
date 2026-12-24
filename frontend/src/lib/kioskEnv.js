// kioskEnv — single place to answer "is this one of our own displays?"
//
// Dayside's own window says so itself: it adds `DaysideTerminal/<n>` to its user
// agent (__platforms/linux/terminal/main.mjs). Nothing here guesses from the make of
// browser. On a display, governance (HR locks, the fingerprint UnlockPrompt, the
// presence gate) applies, sessions start by themselves and the simulator is hidden;
// in any other browser a developer is never locked out.
//
// Overrides, for testing one from the other:
//   ?kiosk      / ?kiosk=1   → force kiosk ON
//   ?kiosk=0    / ?nokiosk   → force kiosk OFF
//
// Memoized: the environment doesn't change within a page session. (The "touch hides
// the cursor" affordance in FitnessApp is a UX concern on top of this.)

let _cached;

export function isKioskEnv() {
  if (_cached !== undefined) return _cached;
  _cached = computeKioskEnv();
  return _cached;
}

function computeKioskEnv() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has('nokiosk')) return false;
    if (params.has('kiosk')) {
      const v = params.get('kiosk');
      return v !== '0' && v !== 'false';
    }
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') return false;
    return /\bDaysideTerminal\//.test(window.navigator?.userAgent || '');
  } catch {
    return false;
  }
}

// Test-only: reset the memoized value so a suite can vary the environment.
export function __resetKioskEnvCache() {
  _cached = undefined;
}

export default isKioskEnv;

/**
 * A developer's own machine — the only place a household approval may be
 * skipped for "not being the kiosk".
 *
 * Deliberately NOT the inverse of isKioskEnv. That answers a presentation
 * question (is this our own display, so hide the cursor?) and is false on every
 * phone, tablet and laptop in the house. The arcade's admin gate once used it as
 * its exemption, so any browser that was not the garage display opened games with
 * no approval at all.
 */
export function isLocalDevHost() {
  try {
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}
