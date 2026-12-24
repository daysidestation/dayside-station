/**
 * A touch screen on a wall or a stand stays fixed in view: no pinch and no
 * double-tap zoom. One-finger scrolling still works. Set on <html>, since zoom
 * is allowed only where every ancestor allows it, and undone when the screen goes.
 */
export function lockTouchZoom(doc) {
  const html = doc?.documentElement;
  if (!html) return () => {};
  const before = html.style.touchAction;
  html.style.touchAction = 'pan-x pan-y';
  return () => { html.style.touchAction = before; };
}
