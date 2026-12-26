// A score as an open book: whole systems grouped into pages, two pages at a time. Plain geometry in the engraving's
// own coordinates.
import { windowEnd } from '../../../../../__app_modules/learning/piano/browser/score-pages.mjs';

const MARGIN = 10;

/**
 * The pages of a score, first to last, each system on one of them only.
 * @param {number[]} cuts from `systemCuts`: the line above each system and the one under the last
 * @param {number} height of the paper, in the engraving's pixels
 * @returns {Array<{ start: number, end: number, top: number, bottom: number }>} systems `start` to `end - 1`
 */
export function bookPages(cuts = [], height = 0) {
  const pages = [];
  const total = Math.max(0, cuts.length - 1);
  for (let start = 0; start < total;) {
    const end = windowEnd(cuts, start, height);
    const ink = cuts.ink;
    pages.push({ start, end, top: ink ? Math.max(cuts[start], ink[start][0] - MARGIN) : cuts[start],
      bottom: ink ? Math.min(cuts[end], ink[end - 1][1] + MARGIN) : cuts[end] });
    start = end;
  }
  return pages;
}

/** The systems a run of measures touches, as [first, last], or null. */
export function systemsOf(systems, from, to) {
  const first = systems.findIndex(system => system.lastMeasure >= from && system.firstMeasure <= to);
  if (first < 0) return null;
  let last = first;
  while (last + 1 < systems.length && systems[last + 1].firstMeasure <= to) last++;
  return [first, last];
}

/**
 * The left page of the open book. It stays while the highlight is on a page that shows; a highlight over the turn of
 * a leaf opens the book there, so that both its pages show.
 */
export function openAt(pages, current, touched) {
  if (!touched || !pages.length) return Math.min(current, Math.max(0, pages.length - 1));
  const pageOf = system => pages.findIndex(page => system >= page.start && system < page.end);
  const first = pageOf(touched[0]);
  const last = pageOf(touched[1]);
  if (first >= current && last <= current + 1) return current;
  if (last > first && first % 2 === 1) return first;
  return first - (first % 2);
}

/** How much larger a piece of one page is drawn, to use the room two pages would take. */
export const loneZoom = ({ width, height }, room) => Math.max(1, Math.min(1.8, room.width / width, room.height / height));

/** Boxes over the measures `from` to `to`: one per system, as tall as the system's ink. */
export function highlightBoxes({ rects, systems, cuts, from, to }) {
  return systems.flatMap((system, index) => {
    const first = Math.max(from, system.firstMeasure);
    const last = Math.min(to, system.lastMeasure);
    const bars = rects.slice(first, last + 1).filter(rect => rect && rect.system === system.system);
    if (first > last || !bars.length) return [];
    const [top, bottom] = cuts.ink?.[index] ?? [system.top, system.bottom];
    return [{ system: index, left: Math.min(...bars.map(rect => rect.left)), right: Math.max(...bars.map(rect => rect.right)), top, bottom }];
  });
}
