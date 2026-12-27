/**
 * Gamepads with their buttons at the standard places.
 *
 * A browser that knows a pad says `mapping: "standard"`, and button 9 is Start. For another pad it passes
 * the kernel's own numbers on, gaps included. Such a pad is read by its description (`describePads`), which
 * comes from the household's configuration. A pad nobody described is handed on as it is: nothing is guessed.
 *
 * `navigator.getGamepads` itself is never touched, so what reads the pad for itself still gets the browser's
 * own numbers.
 */
const STANDARD_BUTTONS = 17;
const RELEASED = Object.freeze({ pressed: false, touched: false, value: 0 });
let described = [];

/**
 * @param {Array<{ match: RegExp, buttons: Record<number, number> }>} pads  `buttons`: standard place -> the
 *   number the pad has there. A place that is not named has no button.
 */
export function describePads(pads) { described = Array.isArray(pads) ? pads : []; }

/** One pad at the standard places. Its sticks stay as they are. */
export function standardPad(pad) {
  if (!pad || pad.mapping === 'standard') return pad;
  const found = described.find(({ match }) => match.test(pad.id));
  if (!found) return pad;
  const buttons = Array.from({ length: STANDARD_BUTTONS }, (_, place) => pad.buttons?.[found.buttons[place]] ?? RELEASED);
  return { id: pad.id, index: pad.index, connected: pad.connected, timestamp: pad.timestamp, mapping: 'standard', axes: pad.axes, buttons };
}

const browserPads = () => (typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []);

/** What `navigator.getGamepads()` answers, empty slots included, each pad at the standard places. */
export const standardPads = read => Array.from((read ?? browserPads)() || [], standardPad);
