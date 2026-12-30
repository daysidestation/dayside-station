// Safari, on a Mac and on an iPad, does not focus a button that is clicked or
// tapped: the page's focus is still on the body when the button's dialog
// opens. A dialog that remembers "what had focus" then has nothing to return
// to. The button that was just pressed is what opened it.
const PRESS_WINDOW_MS = 1000;
let pressed = null;

if (typeof document !== 'undefined') {
  document.addEventListener('click', (event) => {
    const element = event.target?.closest?.('button, a[href], [role="button"]');
    pressed = element ? { element, at: Date.now() } : null;
  }, true);
}

/** What opened the overlay that is opening now: the focused element, or the button pressed a moment ago. */
export function overlayOpener() {
  const active = document.activeElement;
  if (active && active !== document.body) return active;
  const recent = pressed && Date.now() - pressed.at < PRESS_WINDOW_MS && pressed.element.isConnected;
  return recent ? pressed.element : active;
}
