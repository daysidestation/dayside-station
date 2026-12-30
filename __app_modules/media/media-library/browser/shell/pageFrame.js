import { READING_ZOOMS } from '@shared-contracts/media/reading.mjs';

/** Every screen here that is worked from afar is this wide for its height, or near enough to draw a frame by. */
export const SCREEN_SHAPE = 16 / 9;
export const MAX_ZOOM = READING_ZOOMS.at(-1);
/** How close a press on the page goes. */
export const PRESS_ZOOM = 2.5;
export const WHOLE = Object.freeze({ zoom: 1, x: 0.5, y: 0.5 });

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The part of the picture that is on the screen, from 0 to 1. `shape`: the picture's width over its height. */
export function seenPart(shape, { zoom, x, y }) {
  const width = Math.min(1, 1 / (Math.min(1, shape / SCREEN_SHAPE) * zoom));
  const height = Math.min(1, 1 / (Math.min(1, SCREEN_SHAPE / shape) * zoom));
  return { left: clamp(x - width / 2, 0, 1 - width), top: clamp(y - height / 2, 0, 1 - height), width, height };
}

/** A view the screen can show: no closer than it goes, and never past the edge of the picture. Nearly whole is whole. */
export function viewOf(shape, { zoom, x, y }) {
  if (!(zoom >= 1.08)) return WHOLE;
  const near = Math.min(MAX_ZOOM, zoom);
  const { left, top, width, height } = seenPart(shape, { zoom: near, x, y });
  return { zoom: near, x: left + width / 2, y: top + height / 2 };
}

/** The picture as wide as the screen, from its top. Whole, when it is that wide already. */
export const widthView = (shape) => viewOf(shape, { zoom: SCREEN_SHAPE / shape, x: 0.5, y: 0 });

/** One step in or out, keeping what is in the middle. */
export function stepView(shape, view, way) {
  const zoom = way > 0 ? READING_ZOOMS.find((step) => step > view.zoom + 0.01) : READING_ZOOMS.findLast((step) => step < view.zoom - 0.01);
  return viewOf(shape, { ...view, zoom: zoom ?? view.zoom });
}
