/**
 * The player's own fullscreen (no sidebar or footer), for a screen whose app has one.
 *
 * The app that owns the layout offers it (`offerPlaybackFullscreen`) and reports each
 * change (`reportPlaybackFullscreen`); a remote's `fullscreen` setting asks for it
 * (`requestPlaybackFullscreen`). `getPlaybackFullscreen()` is null while no app offers
 * it, so a screen without one reports nothing and refuses the setting.
 */
const listeners = new Set();
let handler = null;
let current = null;

function notify() {
  for (const listener of [...listeners]) {
    try { listener(current); } catch { /* a listener never breaks the setting */ }
  }
}

/** true / false while an app offers fullscreen; null while none does. */
export function getPlaybackFullscreen() { return handler ? current : null; }

/**
 * An app offers its fullscreen: `request(on)` switches its layout. Returns the
 * withdrawal (on unmount), after which the screen reports none again.
 */
export function offerPlaybackFullscreen(initial, request) {
  const mine = { request };
  handler = mine;
  current = Boolean(initial);
  notify();
  return () => {
    if (handler !== mine) return;
    handler = null;
    current = null;
    notify();
  };
}

/** The offering app's layout changed (a remote's request or its own button). */
export function reportPlaybackFullscreen(on) {
  if (!handler || current === Boolean(on)) return;
  current = Boolean(on);
  notify();
}

/**
 * A remote asks for fullscreen on or off; false when no app offers it here. Otherwise
 * the app's own answer when it gives one ('applied', or why not, e.g. 'layout'), else true.
 */
export function requestPlaybackFullscreen(on) {
  if (!handler || typeof on !== 'boolean') return false;
  const answer = handler.request(on);
  return typeof answer === 'string' ? answer : true;
}

export function subscribePlaybackFullscreen(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam. */
export function resetPlaybackFullscreen() { handler = null; current = null; listeners.clear(); }
