/**
 * How the pages of a document are grouped on a screen: one page at a time on a
 * tall screen, two side by side on a wide one.
 */

/** Two pages side by side on a screen clearly wider than tall, otherwise one. */
export const columnsFor = ({ width, height }) => (width > 0 && height > 0 && width / height >= 1.2 ? 2 : 1);

/** A page wider than tall is already a spread (two printed pages scanned as one). */
const isSpread = (page) => Number(page?.width) > Number(page?.height);

/**
 * Pages grouped as they appear together, as lists of page indexes. With two
 * columns the cover and any spread stand alone, and pairing starts again after
 * a spread.
 *
 * @param {Array<{index: number, width?: number, height?: number}>} pages
 * @param {1|2} columns
 * @returns {number[][]}
 */
export function groupPages(pages, columns) {
  if (columns !== 2) return pages.map((page) => [page.index]);
  const groups = [];
  let open = null;
  for (const page of pages) {
    if (page.index === 1 || isSpread(page)) { open = null; groups.push([page.index]); continue; }
    if (open) { open.push(page.index); open = null; continue; }
    open = [page.index];
    groups.push(open);
  }
  return groups;
}

/** The position of the group that holds a page, or -1. */
export const groupOf = (groups, index) => groups.findIndex((group) => group.includes(index));

const NEARBY = 8;
/** Small pictures of the pages around the open one, two before it and the rest after, as `{ page, picture }`. */
export function nearbyPages(pages, open) {
  const start = Math.max(0, Math.min(open - 3, pages.length - NEARBY));
  return pages.slice(start, start + NEARBY).filter((entry) => entry.thumbnail).map(({ index, thumbnail }) => ({ page: index, picture: thumbnail }));
}

const PAGE_ASPECT = 0.7;
/** Width over height of a page; the usual page shape when a manifest does not say. */
export const aspectOf = (page) => (page?.width > 0 && page?.height > 0 ? page.width / page.height : PAGE_ASPECT);

/**
 * The drawn size of the pages on screen, side by side at one height: the largest
 * that fits the box (`page`), or as wide as the box (`width`).
 *
 * @returns {Array<{width: number, height: number}>|null} null while the box has no size
 */
export function drawnSizes(aspects, box, fit) {
  if (!(box.width > 0) || !(box.height > 0) || aspects.length === 0) return null;
  const across = box.width / aspects.reduce((sum, aspect) => sum + aspect, 0);
  const height = fit === 'width' ? across : Math.min(across, box.height);
  return aspects.map((aspect) => ({ width: aspect * height, height }));
}
