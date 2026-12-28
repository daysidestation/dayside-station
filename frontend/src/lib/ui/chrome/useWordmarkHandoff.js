import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';

// Survive the gap between the outgoing header and a lazy app's first render.
// The pointer can leave even while there is no header mounted.
let pending;

export function cancelWordmarkHandoff() {
  pending?.cancel();
}

export function handOffWordmark(event, trigger, href, pointerDownType) {
  if (event.detail === 0 || (event.nativeEvent.pointerType || pointerDownType) !== 'mouse'
      || !window.matchMedia('(hover: hover)').matches) return;

  const origin = trigger.getBoundingClientRect();
  const menu = event.currentTarget.closest('.ds-launcher').getBoundingClientRect();
  const gap = {
    left: Math.max(origin.left, menu.left),
    right: Math.min(origin.right, menu.right),
    top: Math.min(origin.bottom, menu.bottom),
    bottom: Math.max(origin.top, menu.top),
  };
  pending?.cancel();
  const controller = new AbortController();
  const handoff = { href, origin, cancel: () => finish(false) };
  pending = handoff;

  function finish(animate) {
    if (controller.signal.aborted) return;
    controller.abort();
    handoff.restore?.(animate);
    if (pending === handoff) pending = null;
  }

  function track({ clientX: x, clientY: y, pointerType, target }) {
    if (pointerType === 'mouse') {
      // Include the short gap, and any wider trigger/menu after reopening.
      if (target.closest?.('.ds-launcher, button.ds-wordmark')) return;
      if ([origin, menu, gap].some(rect =>
        x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) return;
    }
    finish(true);
  }

  const options = { capture: true, signal: controller.signal };
  window.addEventListener('pointermove', track, options);
  window.addEventListener('pointerdown', track, options);
  document.documentElement.addEventListener('pointerleave', () => finish(true), { signal: controller.signal });
  for (const type of ['blur', 'resize', 'popstate', 'pagehide', 'keydown']) {
    window.addEventListener(type, handoff.cancel, { signal: controller.signal });
  }

  // BrowserRouter updates history synchronously after all link guards run.
  queueMicrotask(() => {
    if (window.location.pathname !== href) handoff.cancel();
  });
}

export function useWordmarkHandoff(trigger, home) {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    const handoff = pending;
    const button = trigger.current;
    if (!handoff) return;
    if (pathname !== handoff.href && !pathname.startsWith(handoff.href + '/')) {
      handoff.cancel();
      return;
    }
    if (!button || home !== handoff.href) return;

    // Remeasure across index redirects (Feed switches to a fluid header).
    const natural = button.getBoundingClientRect();
    const marginLeft = (handoff.origin.left - natural.left) + 'px';
    const translate = '0 ' + (handoff.origin.top - natural.top) + 'px';
    button.style.setProperty('--launcher-offset', marginLeft);
    button.style.setProperty('--launcher-rise', translate);
    handoff.restore = animate => {
      button.style.removeProperty('--launcher-offset');
      button.style.removeProperty('--launcher-rise');
      if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        button.animate([{ marginLeft, translate }, { marginLeft: '0px', translate: 'none' }],
          { duration: 180, easing: 'ease-out' });
      }
    };
    return () => {
      handoff.restore(false);
      handoff.restore = null;
      queueMicrotask(() => {
        if (!handoff.restore) handoff.cancel();
      });
    };
  }, [trigger, home, pathname]);
}
