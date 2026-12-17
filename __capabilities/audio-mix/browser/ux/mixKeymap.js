/**
 * Keys inside the open mixer panel (spec §5h): Up/Down move between rows,
 * Left/Right step the focused row, Enter (gamepad A) mutes, Escape /
 * Backspace / Back (gamepad B) closes.
 *
 * Gamepads reach the page as key events. A surface whose gamepad adapter
 * sends `GamepadA`/`GamepadB` gets A = mute and B = close; one that maps
 * every face button to Enter gets mute on all of them and closes with its
 * Back key.
 */
const ACTIONS = Object.freeze({
  ArrowUp: 'prev',
  ArrowDown: 'next',
  ArrowLeft: 'down',
  ArrowRight: 'up',
  Enter: 'mute',
  GamepadA: 'mute',
  Escape: 'close',
  Backspace: 'close',
  GamepadB: 'close',
  BrowserBack: 'close',
  GoBack: 'close',
});

/** @returns {'prev'|'next'|'down'|'up'|'mute'|'close'|null} */
export function mixPanelKeyAction(event) {
  if (!event || event.ctrlKey || event.altKey || event.metaKey) return null;
  return ACTIONS[event.key] ?? null;
}
