/** The number pad as a remote control: arrows on 8 4 6 2, and around them what a hand resting there wants next. */
const NUMPAD = Object.freeze({
  Numpad4: 'ArrowLeft', Numpad6: 'ArrowRight', Numpad8: 'ArrowUp', Numpad2: 'ArrowDown',
  Numpad7: '[', Numpad9: ']',
  Numpad1: 'Home', Numpad3: 'End',
  Numpad5: 'Enter', NumpadDivide: 'Escape', NumpadMultiply: 'w', NumpadDecimal: '?',
});

/**
 * The key the reader acts on. A number pad with Num Lock off already sends arrows
 * and the like, and those are left as they are.
 */
export function readerKey(event) {
  const { key } = event;
  if (key?.length !== 1) return key;
  return NUMPAD[event.code] ?? key.toLowerCase();
}
