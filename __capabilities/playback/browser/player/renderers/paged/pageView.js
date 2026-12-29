import { READING_ZOOMS } from '@shared-contracts/media/reading.mjs';

/**
 * Zoom and pan of the pages on screen.
 *
 * `x` and `y` say where the view sits over the picture, as a fraction of the
 * viewport from its centre: `y` of `-limitY` is the top of the page and
 * `+limitY` the bottom. The limits are how far the picture overflows the
 * viewport on each side; the reader measures them and passes them in.
 */

export const initialView = Object.freeze({ fit: 'page', zoom: 1, x: 0, y: 0 });

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const within = (value, limit) => clamp(value, 0 - (limit || 0), limit || 0);

export function pageView(state, action) {
  switch (action?.type) {
    case 'zoom': {
      // The step before or after where it is: a remote's pinch leaves it between two.
      const zoom = action.to === 'reset' ? 1
        : action.to === 'in' ? READING_ZOOMS.find((step) => step > state.zoom + 0.01) ?? READING_ZOOMS.at(-1)
          : READING_ZOOMS.findLast((step) => step < state.zoom - 0.01) ?? 1;
      return zoom === 1 ? { ...state, zoom, x: 0, y: 0 } : { ...state, zoom };
    }
    case 'fit':
      return { ...initialView, fit: action.to === 'width' ? 'width' : 'page' };
    case 'pan':
      return { ...state, x: within(state.x + (action.dx || 0), action.limitX), y: within(state.y + (action.dy || 0), action.limitY) };
    // One exact part of the pages: `at` is the point of the picture (0 to 1) at the middle of the screen, and
    // `size` the whole picture at its page fit, as a fraction of the viewport.
    case 'view': {
      const side = (at, size) => within((at - 0.5) * size * action.zoom, Math.max(0, (size * action.zoom - 1) / 2));
      return { fit: 'page', zoom: action.zoom, x: side(action.at.x, action.size.width), y: side(action.at.y, action.size.height) };
    }
    // A new page starts at its top, at the zoom the last one was read at.
    case 'turn':
      return { ...state, x: 0, y: 0 - (action.limitY || 0) };
    default:
      return state;
  }
}
