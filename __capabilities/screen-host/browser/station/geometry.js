import { observeVisualViewport } from '../../../../frontend/src/lib/ui/observeVisualViewport.js';

function overlap(start, length, offset = 0, extent) {
  return Math.max(0, Math.min(start + length, offset + extent) - Math.max(start, offset));
}

export function measure(root, win) {
  const rect = root.getBoundingClientRect();
  const style = win.getComputedStyle(root);
  // Client metrics are integers. Round only the inferred scrollbar gutters
  // so subpixel dimensions from the bounding rectangle survive.
  function axis(start, end, size, clientSize, clientStart) {
    const border = parseFloat(style[`border${start}Width`]) || 0;
    const inner = size - border - (parseFloat(style[`border${end}Width`]) || 0);
    const gutter = Math.max(0, Math.round(inner) - (clientSize ?? Math.round(inner)));
    const leading = Math.max(0, (clientStart ?? 0) - Math.round(border));
    const padding = parseFloat(style[`padding${start}`]) || 0;
    return {
      offset: border + leading + padding,
      length: Math.max(0, inner - gutter - padding - (parseFloat(style[`padding${end}`]) || 0)),
    };
  }
  const { offset: left, length: width } = axis('Left', 'Right', rect.width, root.clientWidth, root.clientLeft);
  const { offset: top, length: height } = axis('Top', 'Bottom', rect.height, root.clientHeight, root.clientTop);
  const layout = { width, height };
  const viewport = win.visualViewport;
  const visible = viewport ? {
    width: overlap(rect.left + left, width, viewport.offsetLeft, viewport.width),
    height: overlap(rect.top + top, height, viewport.offsetTop, viewport.height),
  } : layout;
  const dpr = win.devicePixelRatio || 1;
  const display = win.screen ? { width: win.screen.width, height: win.screen.height } : null;
  return {
    layout, visible, display, dpr,
    pixels: { width: Math.round(width * dpr), height: Math.round(height * dpr) },
    orientation: width === height ? 'square' : width > height ? 'landscape' : 'portrait',
  };
}

function sameBounds(a, b) {
  return a?.width === b?.width && a?.height === b?.height;
}

export function observeGeometry(root, notify) {
  const win = root.ownerDocument.defaultView;
  let previous, resolution;
  function update() {
    const next = measure(root, win);
    if (previous?.dpr !== next.dpr) {
      // A resolution query only watches transitions into or out of one density.
      resolution?.removeEventListener('change', update);
      resolution = win.matchMedia?.(`(resolution: ${next.dpr}dppx)`);
      resolution?.addEventListener('change', update);
    } else if (sameBounds(previous.layout, next.layout)
      && sameBounds(previous.visible, next.visible)
      && sameBounds(previous.display, next.display)) return;
    previous = next;
    notify(next);
  }

  const observer = win.ResizeObserver && new win.ResizeObserver(update);
  observer?.observe(root);
  win.addEventListener('scroll', update);
  const stopViewport = observeVisualViewport(update, win);
  return () => {
    win.removeEventListener('scroll', update);
    stopViewport();
    observer?.disconnect();
    resolution?.removeEventListener('change', update);
  };
}
