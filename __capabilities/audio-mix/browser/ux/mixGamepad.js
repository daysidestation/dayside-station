/**
 * The mixer panel's own gamepad loop (standard mapping): D-pad 12-15, A (0),
 * B (1). Edge-triggered: a held button acts once; a button already held when
 * the loop starts (the A that opened the panel) acts only after a release.
 */
import { useEffect, useRef } from 'react';

const BUTTONS = Object.freeze({ 12: 'prev', 13: 'next', 14: 'down', 15: 'up', 0: 'mute', 1: 'close' });

export function padPressed(pads) {
  const held = new Set();
  for (const pad of pads || []) {
    if (!pad?.buttons) continue;
    for (const index of Object.keys(BUTTONS)) if (pad.buttons[index]?.pressed) held.add(Number(index));
  }
  return held;
}

const readPads = () => {
  try { return [...(navigator.getGamepads?.() || [])].filter(Boolean); } catch (_) { return []; }
};

/** Polls only while `active`; hands each new press to `onAction(action)`. */
export function useMixGamepad(active, onAction) {
  const latest = useRef(onAction);
  latest.current = onAction;
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return undefined;
    let raf = null;
    let stopped = false;
    let previous = null;
    const poll = () => {
      if (stopped) return;
      const held = padPressed(readPads());
      if (previous) {
        for (const index of held) if (!previous.has(index)) latest.current?.(BUTTONS[index]);
      }
      previous = held;
      if (!stopped) raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => { stopped = true; if (raf !== null) cancelAnimationFrame(raf); };
  }, [active]);
}
