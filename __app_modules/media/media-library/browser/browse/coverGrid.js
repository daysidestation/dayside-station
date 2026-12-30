// browse/coverGrid.js
// How a page of rows is laid out. What people know by its cover (a film, a series, a book, an
// album) is a grid of covers; what they look for by name (a playlist, an artist, a genre, a song,
// a folder) is a list, in as many columns as fit when a row is no more than its name and its facts.
import { artMix } from './artMix.js';
import { artUrlOf } from './artShape.js';

const BY_COVER = new Set(['movie', 'show', 'series', 'course', 'album', 'audiobook', 'book', 'ebook', 'issue', 'document', 'comic', 'magazine', 'collection']);
// The first page decides: rows that come later never turn a list into a grid.
const LOOKED_AT = 50;
const typeOf = (row) => String(row?.type ?? row?.metadata?.type ?? '').toLowerCase();

/** The frame of the grid these rows stand in ('tall', 'landscape', 'square'); null when they are a list. */
export function coverFrameOf(rows) {
  const first = (rows ?? []).slice(0, LOOKED_AT);
  if (!first.length) return null;
  const known = first.filter((row) => BY_COVER.has(typeOf(row)));
  if (known.length < first.length * 0.75 || known.filter(artUrlOf).length < first.length / 2) return null;
  // One frame for all: the shape most of them have. Another shape stands whole in it.
  return artMix(first).shape;
}

const BY_MAKER = new Set(['album', 'audiobook', 'book', 'ebook']);
const makerOf = (row) => row?.artist ?? row?.albumArtist ?? row?.metadata?.artist ?? row?.metadata?.author ?? row?.metadata?.parentTitle ?? row?.parentTitle ?? null;

/**
 * The one line under a cover: what tells it from its neighbours. The kind is left out, the page has said
 * it; who made it leads where that is how it is known, then the year.
 * @param {string} subtitle  the row's own facts (search/resultPresentation.js)
 * @param {string|null} kind  the word for its kind
 */
export function coverLine(row, subtitle, kind) {
  const maker = BY_MAKER.has(typeOf(row)) ? makerOf(row) : null;
  const told = String(subtitle ?? '').split(' · ').filter((part) => part && part !== kind);
  return [...new Set([maker, row?.year ?? row?.metadata?.year ?? null, ...told].filter(Boolean).map(String))].join(' · ') || null;
}

const LISTS = new Set(['genres', 'decades']);
const TALL = new Set(['film', 'show', 'course', 'collection']);

/** The same before any row is known, from what is known of the shelf (catalog/overview.js) and its open panel. */
export function expectedFrame(shelf, panel = null) {
  if (!shelf || LISTS.has(panel)) return null;
  if (panel === 'collections' || TALL.has(shelf.kind)) return 'tall';
  if (shelf.from?.length && shelf.from.every((id) => id.startsWith('komga:'))) return 'tall';
  return shelf.kind === 'book' ? 'square' : null;
}
