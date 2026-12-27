// "Did the person just Tab here?" — for UI that should react to keyboard
// navigation but not to programmatic focus (a sheet returning focus to its
// opener) or to a tap. Stricter than :focus-visible, which browsers also grant
// to script-driven focus after any keyboard use (e.g. Escape closing a sheet).
//
// One capture-phase listener pair per document, installed on first use.
const TAB_WINDOW_MS = 1000;
let lastTabAt = -Infinity;
let installed = false;
// Whether the last input was a key (false until one is pressed), and the
// rings focusOnArrival is holding back until one is.
let keyboardLast = false;
// How many keys and pointers have gone down.
let inputs = 0;
const held = new Set();

/** One key going down. Whoever stops a keydown before it gets to the document hands it over here, as nobody hears it otherwise. */
export function recordKeyDown(event) {
  inputs += 1;
  lastTabAt = event.key === 'Tab' ? Date.now() : -Infinity;
  keyboardLast = true;
  for (const release of [...held]) release();
}

function install() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('keydown', recordKeyDown, true);
  document.addEventListener('pointerdown', () => { inputs += 1; lastTabAt = -Infinity; keyboardLast = false; }, true);
}

/** Call once early (e.g. module scope of a consumer) so the first Tab is seen. */
export function trackKeyboardModality() { install(); }

/** True when the most recent key was Tab, within the last second, with no pointer since. */
export function focusCameFromTab() {
  install();
  return Date.now() - lastTabAt < TAB_WINDOW_MS;
}

/** How many keys and pointers have gone down since the first use. The same number later: nobody has pressed anything since. */
export function inputCount() {
  install();
  return inputs;
}

/** The attribute a stylesheet reads to hold a focus ring back (`[data-arrival-focus]:focus-visible`). */
export const ARRIVAL_FOCUS_ATTR = 'data-arrival-focus';

/**
 * Focus a control for a person who has just arrived on a page (its Play, so
 * Enter plays). A browser draws the keyboard's ring on focus a page sets
 * whenever no pointer has been used yet, so a person who opened the page by
 * its address saw a ring round a button they had not gone to. With a key as
 * the last input the ring shows at once; otherwise the node carries
 * ARRIVAL_FOCUS_ATTR until the first key press or until focus leaves it, and
 * the page's stylesheet holds the ring back while it does.
 * @param {HTMLElement} node
 * @returns {boolean} whether the ring was held back
 */
export function focusOnArrival(node) {
  if (!node) return false;
  install();
  const hold = !keyboardLast;
  if (hold) {
    node.setAttribute(ARRIVAL_FOCUS_ATTR, '');
    const release = () => {
      held.delete(release);
      node.removeAttribute(ARRIVAL_FOCUS_ATTR);
      node.removeEventListener('blur', release);
    };
    held.add(release);
    node.addEventListener('blur', release);
  }
  node.focus({ preventScroll: true });
  return hold;
}
