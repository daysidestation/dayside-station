// Share browser viewport events. The caller decides how the visible bounds
// affect its surface and owns any additional scroll or focus listeners.
export function observeVisualViewport(update, win = window) {
  const viewport = win.visualViewport;
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  win.addEventListener('resize', update);
  update();
  return () => {
    viewport?.removeEventListener('resize', update);
    viewport?.removeEventListener('scroll', update);
    win.removeEventListener('resize', update);
  };
}
