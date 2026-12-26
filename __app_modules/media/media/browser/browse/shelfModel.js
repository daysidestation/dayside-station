// The Browse index pages (2026-12-25): the catalog root ("Library") and a
// source whose rows are libraries ("Movies & TV"). An index row names a shelf,
// says what is on it (its first titles) and how much (a count); its play and
// menu controls wait for the pointer or the keyboard. The words and the order
// are decided here; the counts come from shelfSummaries.js.
import { pathFor } from "./browseHeaderModel.js";
import { browseListUrl } from "./browsePath.js";

/** How many first titles a shelf's row reads and names: three say what the shelf is; more only lengthen the line. */
const SAMPLES = 3;

/** The source whose libraries the root lists outright, under its own heading. */
export const FEATURED_SOURCE = 'plex';

// Curated before alphabetical: what a household opens most comes first, and
// the sources that are usually empty come last, so a row that folds into the
// "Nothing to show" line never moves the rows above it.
const ROOT_ORDER = [
  'plex', 'plex-live', 'abs', 'singalong', 'readalong', 'immich', 'familyphotos',
  'canvas-filesystem', 'art', 'retroarch', 'app',
  'youtube', 'stream', 'freshvideo', 'list', 'query', 'files', 'local-content', 'text', 'agenda', 'intake', 'share',
];

// What a source's rows are called. Without an entry: folders or items.
const UNITS = {
  plex: ['library', 'libraries'],
  'plex-live': ['channel', 'channels'],
  retroarch: ['console', 'consoles'],
  app: ['app', 'apps'],
  immich: ['album', 'albums'],
  familyphotos: ['album', 'albums'],
  'canvas-filesystem': ['picture', 'pictures'],
  art: ['picture', 'pictures'],
};

// A library's rows by kind, in the order the groups are shown.
// `lead`: the general library of its kind ("Movies" among the film libraries)
// is shown first and larger, with pictures of its first titles; the
// specialised ones follow as one line each. No library by such a name: the
// first in the server's order leads.
const GROUPS = [
  { key: 'films', label: 'Films', types: ['movie', 'film'], lead: /^(movies|films?)$/i },
  { key: 'series', label: 'Series', types: ['show', 'series'], lead: /^(tv( shows| series)?|shows|series|television)$/i },
  { key: 'audio', label: 'Audio', types: ['artist', 'album', 'track'], lead: /^music$/i, square: true },
];

const idOf = (row) => String(row?.id ?? row?.itemId ?? '');

/** `plex:` → `plex`; null for anything that is not a source root. */
export function sourceOf(row) {
  return /^([\w-]+):$/.exec(idOf(row))?.[1] ?? null;
}

/** A library of a source (`plex:library/sections/6/all`). */
export function isLibraryRow(row) {
  return row?.sourceType === 'librarySection' && row?.itemType === 'container';
}

/** A row of an index page: a source, or a library. */
export function isShelfRow(row) {
  return !!sourceOf(row) || isLibraryRow(row);
}

/** A page of nothing but libraries is laid out by kind. */
export function isLibraryIndex(rows) {
  return Array.isArray(rows) && rows.length > 1 && rows.every(isLibraryRow);
}

/** Source rows in the curated order; a source this file has not heard of keeps its place after the known ones. */
export function orderSources(rows) {
  const rank = (row) => {
    const at = ROOT_ORDER.indexOf(sourceOf(row));
    return at < 0 ? ROOT_ORDER.length : at;
  };
  return (rows ?? []).map((row, arrival) => ({ row, arrival }))
    .sort((a, b) => rank(a.row) - rank(b.row) || a.arrival - b.arrival)
    .map(({ row }) => row);
}

/**
 * Libraries by kind: Films, Series, Audio, then anything else under "More".
 * Each kind's `lead` library comes first; the server's order is kept after it.
 * One group has no label.
 */
export function groupLibraries(rows) {
  const groups = GROUPS.map((group) => ({ ...group, items: [] }));
  const rest = { key: 'more', label: 'More', items: [] };
  for (const row of rows ?? []) {
    const type = String(row?.type ?? row?.metadata?.type ?? '').toLowerCase();
    (groups.find((group) => group.types.includes(type)) ?? rest).items.push(row);
  }
  const filled = [...groups, rest].filter((group) => group.items.length > 0).map(({ lead, ...group }) => {
    const first = lead ? group.items.find((row) => lead.test(String(row?.title ?? '').trim())) ?? group.items[0] : null;
    // The lead comes first; the others keep the server's order.
    return { ...group, lead: first, items: first ? [first, ...group.items.filter((row) => row !== first)] : group.items };
  });
  return filled.length === 1 ? [{ ...filled[0], label: null }] : filled;
}

/** The featured source's own first page: the same read its Browse page makes. */
export function featuredUrl(row) {
  const id = idOf(row);
  return id ? browseListUrl(pathFor(id), { take: 50 }) : null;
}

/** The first-page read that says how much a shelf holds and names its first titles. */
export function summaryUrl(row) {
  const id = idOf(row);
  return id ? browseListUrl(pathFor(id), { take: SAMPLES }) : null;
}

// A first title worth naming. A file's serial ("YK1028825"), a stand-in
// ("[no artist]", "Various Artists", "???") and a name with no letters say
// nothing; a title that starts with punctuation (". Elijah") is said without
// it, and a folder named in lower case ("poetry") gets its capital.
function sampleName(title) {
  if (typeof title !== 'string' || /^\[.*\]$/.test(title.trim())) return null;
  const name = title.replace(/^[^\p{L}\p{N}'"‘“(]+/u, '').trim();
  if (!/\p{L}/u.test(name) || /^[A-Z]{1,4}[-_]?\d{4,}$/.test(name) || /^various artists$/i.test(name)) return null;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** `{ total, samples, items, folders }` from a first page, or null when it says nothing. */
export function summaryOf(response) {
  if (!response || typeof response !== 'object') return null;
  // An answer with no list is an empty shelf.
  if (!Array.isArray(response.items)) return { total: 0, samples: [], items: [], folders: false };
  const total = Number.isFinite(response.total) ? response.total : response.items.length;
  const samples = response.items.map((item) => sampleName(item?.title ?? item?.label)).filter(Boolean);
  return { total, samples, items: response.items, folders: response.items.length > 0 && response.items.every((item) => item?.itemType === 'container') };
}

const number = (n) => Number(n).toLocaleString('en-US');

/** "704 channels", "3 folders", "3,656" for a library (its page names the kind). */
export function countLabel(row, summary) {
  if (!summary || !Number.isFinite(summary.total)) return null;
  const source = sourceOf(row);
  if (!source) return number(summary.total);
  const [one, many] = UNITS[source] ?? (summary.folders ? ['folder', 'folders'] : ['item', 'items']);
  return `${number(summary.total)} ${summary.total === 1 ? one : many}`;
}

/** The shelf's first titles, as one line. */
export function sampleLine(summary) {
  return summary?.samples?.length ? summary.samples.join(', ') : null;
}

/** Pictures of the shelf's first titles (SAMPLES at most), for the library that leads its kind. */
export function sampleArt(summary) {
  return (summary?.items ?? []).map((item) => item?.thumbnail).filter(Boolean).slice(0, SAMPLES);
}

/** A source that holds nothing, or whose read failed (`failed`): it has nothing to show. */
export function isEmptyShelf(summary) {
  return !!summary && summary.total === 0;
}
