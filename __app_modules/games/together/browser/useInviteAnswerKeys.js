import { useEffect, useState } from 'react';
import { ANSWER_KEYS } from '../portable/together.mjs';

/** Keys struck this soon after the invitation appears were meant for what was there before. */
export const ANSWER_AFTER_MS = 700;

/**
 * Play and Not now, each a key of the piano used as a button: a solo tap, so the key must be the only one down for the
 * whole press and is decided when it is let go (a chord, or a hand resting on another key, answers nothing). A key
 * already down when the invitation appears needs a fresh press, and nothing answers in the first 700 ms.
 * `activeNotes` is the Map of held keys both hosts keep. `soloKeyTap` is the piano's own `useSoloKeyTap`, given by the
 * host: this owner does not import the piano's files (the piano imports this one).
 * Returns `{ armed }`: true once a tap would answer, so the layer can say so (`data-armed`) and whoever presses for a
 * person, as the device tests do, presses after it rather than inside the 700 ms.
 */
export function useInviteAnswerKeys({ soloKeyTap, activeNotes, enabled = true, onPlay, onNotNow, armAfterMs = ANSWER_AFTER_MS }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!enabled) { setArmed(false); return undefined; }
    const timer = setTimeout(() => setArmed(true), armAfterMs);
    return () => clearTimeout(timer);
  }, [armAfterMs, enabled]);
  const on = enabled && armed;
  soloKeyTap(activeNotes, ANSWER_KEYS.play, onPlay, on);
  soloKeyTap(activeNotes, ANSWER_KEYS.notNow, onNotNow, on);
  return { armed: on };
}

export default useInviteAnswerKeys;
