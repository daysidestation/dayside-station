// lib/reading.js
// What is read rather than played: magazines, comics, scanned books, ebooks. The one place that tells them apart, so
// no row, tile or page offers to play one.
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';

const HOLDERS = new Set(['series', 'library']);
const formatOf = (item) => String(item.format ?? item.contentFormat ?? item.metadata?.contentFormat ?? '');

/**
 * 'pages': opens in the page reader, here or on a screen.
 * 'ebook': text that flows, which nothing here can open yet.
 * 'series': holds others, and opens as a list.
 * null: not something to read.
 */
export function readingOf(item) {
  if (!item) return null;
  // `format` is the file's own (pdf, epub) on a search row, and the player's on a page's answer.
  const format = [formatOf(item), String(item.contentFormat ?? item.metadata?.contentFormat ?? '')].find((f) => f.startsWith('readable')) ?? '';
  if (item.mediaType !== 'document' && !format) return null;
  if (isContainer(item) || HOLDERS.has(item.type ?? item.metadata?.type)) return 'series';
  return format === 'readable_flow' || (item.type ?? item.metadata?.type) === 'ebook' ? 'ebook' : 'pages';
}

export const NO_EBOOKS_YET = 'Ebooks can’t be opened here yet.';
