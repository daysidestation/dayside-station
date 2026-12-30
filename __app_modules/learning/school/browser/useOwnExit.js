// useOwnExit.js — lets a School screen tell the shell "I am showing my own way
// out right now", so the locked shell's corner Done is drawn only when nothing
// on screen already offers one.
import { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react';

/** Holds the shell's `claim()`; null outside a School shell (the hook no-ops). */
export const OwnExitContext = createContext(null);

/**
 * The shell side: a count of live claims. `claim()` adds one and returns its
 * release, so overlapping screens (and StrictMode's double effects) balance.
 */
export function useOwnExitRegistry() {
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setClaims((n) => n - 1);
    };
  }, []);
  return { claimed: claims > 0, claim };
}

/**
 * The screen side: call with `true` while this screen shows its own exit
 * (a Done, a Back, a "Stop for now"); the claim is dropped when `active`
 * turns false or the screen unmounts.
 *
 * @param {boolean} active
 */
export function useOwnExit(active) {
  const claim = useContext(OwnExitContext);
  // Before the paint: a later claim shows two exits for a moment.
  useLayoutEffect(() => {
    if (!active || !claim) return undefined;
    return claim();
  }, [active, claim]);
}
