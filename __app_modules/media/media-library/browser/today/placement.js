// today/placement.js
// Which sections stand on Today, and in what order. The page waits for all of them a
// short while and then draws at once what it knows, so nothing that is read is pushed
// down. What comes later takes its place at the end, never above what is there.
import { browserPreference } from '../../../../../frontend/src/lib/browserPreference.js';

/** How long the page waits for every section before it draws the ones it has. */
export const HOLD_MS = 1500;

/**
 * @param {string[]|null} placed - the sections already on the page; null while it still waits
 * @param {{id: string, settled: boolean, shows: boolean}[]} sections - in the order of the page;
 *   `settled`: its read has ended; `shows`: it has something to show, or a failure to say
 * @param {boolean} timeUp - the wait is over
 * @returns {string[]|null} the same array when nothing changes
 */
export function placeSections(placed, sections, timeUp) {
  if (!placed) {
    if (!timeUp && sections.some((section) => !section.settled)) return null;
    return [...sections.filter((s) => s.settled && s.shows), ...sections.filter((s) => !s.settled)].map((s) => s.id);
  }
  const more = sections.filter((s) => s.shows && !placed.includes(s.id)).map((s) => s.id);
  return more.length ? [...placed, ...more] : placed;
}

/**
 * How the page is laid out: by the sections it was first drawn with, for the whole visit. A section
 * that comes later stands below them, so no row and no column changes under a finger.
 * @param {{sections: number, alone: string|null}|null} held - as this visit has it
 * @param {string[]|null} placed - the sections on the page
 */
export function layoutOf(held, placed) {
  if (held || !placed?.length) return held;
  return { sections: placed.length, alone: placed.length === 1 ? placed[0] : null };
}

// The sections the last visit had: a household without occasions is not shown a place for them.
const lastPlaced = browserPreference('media.today.sections', null, (raw) => {
  const ids = JSON.parse(raw);
  return Array.isArray(ids) && ids.length ? ids : null;
});

/** The sections to keep a place for while the page waits. */
export function expectedSections(all) {
  const known = (lastPlaced.read() ?? []).filter((id) => all.includes(id));
  return known.length ? known : [...all];
}

/** @param {string[]} ids - the sections with something in them, in the order of the page */
export function rememberSections(ids) {
  const next = JSON.stringify(ids);
  if (ids.length && JSON.stringify(lastPlaced.read()) !== next) lastPlaced.write(next);
}
