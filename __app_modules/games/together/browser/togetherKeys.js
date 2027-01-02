import { ANSWER_KEYS, ANSWER_KEY_NAMES, isAnswerKey } from '../portable/together.mjs';

export { ANSWER_KEYS, ANSWER_KEY_NAMES, isAnswerKey };

let holds = 0;
const listeners = new Set();

/**
 * Keeps the two answer keys away from everything but the answer while an invitation is shown. Reference-counted: each
 * call must be released once, and the keys stay masked until every call has been.
 */
export function maskAnswerKeys() {
  holds += 1;
  for (const fn of listeners) fn(true);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds === 0) for (const fn of listeners) fn(false);
  };
}

/** True when `note` is an answer key and an invitation is shown. */
export function isMasked(note) {
  return holds > 0 && isAnswerKey(note);
}

/**
 * True when `note` must be left out of what games and the launcher read (`activeNotes`, `noteHistory`, note events).
 * The only place the rule is decided. The answer hook reads the unmasked feed instead.
 */
export function dropMasked(note) {
  return isMasked(note);
}

/** `fn(masked)` is called whenever the mask turns on or off. Returns the unsubscribe. */
export function subscribeMask(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
