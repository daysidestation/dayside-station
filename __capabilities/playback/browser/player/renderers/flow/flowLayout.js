// How the text of a chapter falls into screens: columns side by side, one screen of them at a time.
import { PAGE_LETTERS, lettersIn, textNodes } from './epubBook.js';

const GAP = 56;
const LINE = 620; // the longest comfortable line, in the page's own pixels
const EDGE = 24;
const TWO_FROM = 900;
/** The text sizes a book steps through. */
export const TEXT_SIZES = Object.freeze([0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5]);

/**
 * The page is laid out small and drawn larger, so every size in a book grows alike, whatever its own styles ask for.
 * @param {{width: number, height: number}} box the room for the text
 * @returns {{ scale, columns, column, gap, width, height }} all but `scale` in the page's own pixels
 */
export function flowGeometry(box, { zoom = 1, layout = 'auto', far = false } = {}) {
  const scale = zoom * (far ? Math.max(1.2, box.height / 620) : box.width < 600 ? 1.1 : 1.25);
  const room = { width: Math.max(120, box.width / scale - 2 * EDGE), height: Math.max(120, Math.floor(box.height / scale)) };
  const columns = layout === 'single' ? 1 : layout === 'double' ? 2 : room.width >= TWO_FROM && box.width > box.height ? 2 : 1;
  const column = Math.floor(Math.min(LINE, (room.width - (columns - 1) * GAP) / columns));
  return { scale, columns, column, gap: GAP, width: columns * column + (columns - 1) * GAP, height: room.height };
}

/** What the reader adds to a book's own styles. */
export function readerStyle({ column, gap, width, height }) {
  return `html{margin:0!important;padding:0!important;height:${height}px!important;width:${width}px!important;overflow:hidden!important;font-size:16px!important;background:none!important;color-scheme:dark}
body{box-sizing:border-box!important;margin:0!important;padding:0!important;border:0!important;position:static!important;float:none!important;width:${width}px!important;max-width:none!important;min-width:0!important;height:${height}px!important;max-height:none!important;min-height:0!important;column-width:${column}px!important;column-gap:${gap}px!important;column-fill:auto!important;column-rule:0!important;overflow:visible!important;color:#e6e4df!important;background:none!important;line-height:1.5;overflow-wrap:break-word;-webkit-text-size-adjust:100%;text-size-adjust:100%;font-family:Georgia,'Times New Roman',serif}
body *{color:inherit!important;background-color:transparent!important;max-width:100%!important}
a[href]{color:#8ab4f8!important;text-decoration:none}
img,svg{max-height:${height}px!important;object-fit:contain;break-inside:avoid}
p{orphans:2;widows:2}`;
}

/** The first column a rectangle is in, counted from the start of the chapter. */
const columnAt = (rect, origin, { column, gap }, rtl) => Math.max(0, Math.floor(((rtl ? origin.right - rect.right : rect.left - origin.left) + 1) / (column + gap)));

/**
 * Where a laid out chapter's pages fall.
 * @returns {{ screens: number, pageScreens: number[], screenOf(element): number }} `pageScreens[i]`: the screen the
 *   chapter's page i starts on
 */
export function measureSection(doc, geometry, pages, rtl) {
  const { body } = doc;
  const { column, gap, columns, width } = geometry;
  const box = body.getBoundingClientRect();
  const origin = { left: box.left, right: box.left + width };
  const screens = Math.max(1, Math.ceil(Math.round((body.scrollWidth + gap) / (column + gap)) / columns));
  const onScreen = (rect) => Math.min(screens - 1, Math.floor(columnAt(rect, origin, geometry, rtl) / columns));
  const pageScreens = [0];
  const range = doc.createRange();
  let seen = 0;
  for (const node of textNodes(body)) {
    const letters = lettersIn(node.data);
    let within = 0;
    let index = -1;
    while (pageScreens.length < pages && pageScreens.length * PAGE_LETTERS < seen + letters) {
      const wanted = pageScreens.length * PAGE_LETTERS - seen;
      while (within <= wanted) { index += 1; if (/\S/.test(node.data[index])) within += 1; }
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = range.getClientRects()[0];
      pageScreens.push(rect ? Math.max(pageScreens.at(-1), onScreen(rect)) : pageScreens.at(-1));
    }
    seen += letters;
  }
  while (pageScreens.length < pages) pageScreens.push(pageScreens.at(-1));
  // A picture alone, such as the cover, stands in the middle rather than in the first of two columns.
  const inset = seen === 0 && screens === 1 && columns > 1 && body.scrollWidth <= width && body.querySelectorAll('img, svg').length === 1 ? Math.floor((width - column) / 2) : 0;
  return { screens, pageScreens, inset, screenOf: (element) => { const rect = element?.getClientRects()[0]; return rect ? onScreen(rect) : 0; } };
}

/** The pages on a screen: those that start on it, else the one it is in the middle of. Counted from 0. */
export function pagesOnScreen(pageScreens, screen) {
  const last = Math.max(0, pageScreens.findLastIndex((at) => at <= screen));
  const first = pageScreens.indexOf(screen);
  return { first: first < 0 ? last : first, last };
}
