/**
 * The part of a film that a screen shows: how close (`zoom`, 1 is the whole picture) and what is in the middle
 * (`x`, `y`, from 0 to 1 across and down). Set with the `picture` config setting and reported in `config.picture`,
 * which a screen sends only while it draws a film and can do this.
 */
export const PICTURE_ZOOM_MAX = 4;
export const WHOLE_PICTURE = Object.freeze({ zoom: 1, x: 0.5, y: 0.5 });

const within = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

export const isPictureView = (view) => Boolean(view) && typeof view === 'object'
  && within(view.zoom, 1, PICTURE_ZOOM_MAX) && within(view.x, 0, 1) && within(view.y, 0, 1);

/** The same view, moved so that no edge of the picture comes inside the screen. */
export function heldPicture({ zoom, x, y }) {
  const half = 1 / (2 * zoom);
  const held = (at) => Math.min(1 - half, Math.max(half, at));
  return { zoom, x: held(x), y: held(y) };
}
