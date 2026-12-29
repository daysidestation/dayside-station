import { INPUT_DIRECTIONS } from './commands.mjs';

/** What a `reading` command does to the document a screen is showing. Also the words a screen advertises. */
export const READING_ACTIONS = Object.freeze(['turn', 'goTo', 'zoom', 'fit', 'pan', 'view', 'layout', 'close']);
/** The choices of the actions that take a `to`. */
export const READING_CHOICES = Object.freeze({
  turn: Object.freeze(['next', 'prev']),
  zoom: Object.freeze(['in', 'out', 'reset']),
  fit: Object.freeze(['page', 'width']),
  layout: Object.freeze(['auto', 'single', 'double']),
});
/** The zooms a document steps through; 1 is the page at its fit. */
export const READING_ZOOMS = Object.freeze([1, 1.5, 2, 3, 4]);
const within = (v, low, high) => typeof v === 'number' && v >= low && v <= high;
export const isReadingAction = (v) => READING_ACTIONS.includes(v);

/**
 * `pan` is by direction and the receiver chooses the distance, so a D-pad and a touch
 * controller send the same thing. Scrolling is `pan` up or down.
 * `view` shows one exact part of the open pages, for a remote that shows the pages itself: `page` is the first page
 * showing (a view of pages that are no longer up does nothing), `zoom` the size against the whole pages, and `x`, `y` the
 * point of the picture at the middle of the screen, from 0 to 1. It never turns a page.
 * @returns {{valid: boolean, errors: string[]}}
 */
export function validateReadingParams(p) {
  if (!p || typeof p !== 'object' || !isReadingAction(p.action)) {
    return { valid: false, errors: [`action: required reading action (${READING_ACTIONS.join(', ')})`] };
  }
  const errors = [];
  const choices = READING_CHOICES[p.action];
  if (choices && !choices.includes(p.to)) errors.push(`to: required for ${p.action} (${choices.join(', ')})`);
  if (['goTo', 'view'].includes(p.action) && !(Number.isSafeInteger(p.page) && p.page > 0)) errors.push(`page: required positive integer for ${p.action}`);
  if (p.action === 'pan' && !INPUT_DIRECTIONS.includes(p.direction)) errors.push(`direction: required for pan (${INPUT_DIRECTIONS.join(', ')})`);
  if (p.action === 'view') {
    if (!within(p.zoom, 1, READING_ZOOMS.at(-1))) errors.push(`zoom: required for view (1 to ${READING_ZOOMS.at(-1)})`);
    for (const axis of ['x', 'y']) if (!within(p[axis], 0, 1)) errors.push(`${axis}: required for view (0 to 1)`);
  }
  return { valid: errors.length === 0, errors };
}

/** What is read on a screen: pages, or the flowing text of an ebook. */
export const isReadFormat = (format) => format === 'readable_paged' || format === 'readable_flow';

/**
 * Whether a session says a document has opened on its screen. It shows and does not advance, so it is
 * `paused`; while its pages are still being fetched it is `loading`. The place in it is the reading activity's.
 */
export const hasOpenDocument = (snapshot) => isReadFormat(snapshot?.currentItem?.format) && snapshot.state === 'paused';
