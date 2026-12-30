// lib/reading.js
// What is read rather than played: magazines, comics, scanned books, ebooks. The one place that tells them apart, so
// no row, tile or page offers to play one.
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';

const HOLDERS = new Set(['series', 'library']);
// What says neither its media nor its format (a cover on a shelf) is told by its type, or by a source of nothing else.
const READ_TYPES = new Set(['issue', 'ebook', 'document', 'magazine', 'comic']);
const READ_SOURCES = new Set(['komga']);
const typeOf = (item) => String(item.type ?? item.metadata?.type ?? '').toLowerCase();
const saysRead = (item) => READ_TYPES.has(typeOf(item)) || READ_SOURCES.has(String(item.source ?? String(item.id ?? item.contentId ?? '').split(':')[0]));
const formatOf = (item) => String(item.format ?? item.contentFormat ?? item.metadata?.contentFormat ?? '');

const OPENS = new Set(['epub', 'pdf']);
const fileOf = (item) => String(item.fileFormat ?? item.metadata?.fileFormat ?? 'epub');

/**
 * 'pages': opens in the reader, here or on a screen. An EPUB and a PDF do too.
 * 'closed': an ebook in a kind of file nothing here can open (`closedReason` says which).
 * 'series': holds others, and opens as a list.
 * null: not something to read.
 */
export function readingOf(item) {
  if (!item) return null;
  // `format` is the file's own (pdf, epub) on a search row, and the player's on a page's answer.
  const format = [formatOf(item), String(item.contentFormat ?? item.metadata?.contentFormat ?? '')].find((f) => f.startsWith('readable')) ?? '';
  if (item.mediaType !== 'document' && !format && (item.mediaType || !saysRead(item))) return null;
  if (isContainer(item) || HOLDERS.has(typeOf(item))) return 'series';
  const ebook = format === 'readable_flow' || typeOf(item) === 'ebook';
  return ebook && !OPENS.has(fileOf(item)) ? 'closed' : 'pages';
}

/** Why an ebook has no Read button. */
export const closedReason = (item) => `This book is a ${fileOf(item).toUpperCase()} file, which can’t be opened here yet.`;
