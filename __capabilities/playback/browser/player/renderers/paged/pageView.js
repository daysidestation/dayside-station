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
      const at = Math.max(0, READING_ZOOMS.indexOf(state.zoom));
      const zoom = action.to === 'reset' ? 1 : READING_ZOOMS[clamp(at + (action.to === 'in' ? 1 : -1), 0, READING_ZOOMS.length - 1)];
      return zoom === 1 ? { ...state, zoom, x: 0, y: 0 } : { ...state, zoom };
    }
    case 'fit':
      return { ...initialView, fit: action.to === 'width' ? 'width' : 'page' };
    case 'pan':
      return { ...state, x: within(state.x + (action.dx || 0), action.limitX), y: within(state.y + (action.dy || 0), action.limitY) };
    // A new page starts at its top, at the zoom the last one was read at.
    case 'turn':
      return { ...state, x: 0, y: 0 - (action.limitY || 0) };
    default:
      return state;
  }
}
