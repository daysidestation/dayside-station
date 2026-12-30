// The Browse index pages (2026-12-25): the root ("Catalog") and a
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
  'plex', 'abs', 'komga', 'plex-live', 'singalong', 'readalong', 'immich', 'familyphotos',
  'canvas-filesystem', 'art', 'retroarch', 'app',
  'youtube', 'archive', 'stream', 'url', 'freshvideo', 'list', 'query', 'files', 'local-content', 'text', 'agenda', 'intake', 'share',
];

// What a source's rows are called. Without an entry: folders or items.
const UNITS = {
  abs: ['library', 'libraries'],
  komga: ['library', 'libraries'],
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
// is shown first and larger; the specialised ones follow as one line each.
// No library by such a name: the first in the server's order leads.
const GROUPS = [
  { key: 'films', label: 'Films', types: ['movie', 'film'], lead: /^(movies|films?)$/i },
  { key: 'series', label: 'Series', types: ['show', 'series'], lead: /^(tv( shows| series)?|shows|series|television)$/i },
  { key: 'audio', label: 'Audio', types: ['artist', 'album', 'track'], lead: /^music$/i },
];

/**
 * The page of the sources after the featured one ("Other sources"). It is a
 * Browse path of its own, so it has an address and Back leaves it; no source
 * goes by this name.
 */
export const OTHER_SOURCES_PATH = 'sources';

// The other sources by what a person does with them, in the order shown. A
// source with no entry here goes under "More".
const SOURCE_GROUPS = [
  { key: 'reading', label: 'Books and magazines', sources: ['abs', 'komga'] },
  { key: 'listen', label: 'Watch and listen', sources: ['plex-live'] },
  { key: 'together', label: 'Sing and read', sources: ['singalong', 'readalong'] },
  { key: 'pictures', label: 'Pictures', sources: ['immich', 'familyphotos', 'canvas-filesystem', 'art'] },
  { key: 'play', label: 'Games and apps', sources: ['retroarch', 'app'] },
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

/**
 * Source rows by what they are for ("Watch and listen", "Pictures", …), then
 * anything else under "More". The rows keep the order they came in.
 */
export function groupSources(rows) {
  const groups = SOURCE_GROUPS.map((group) => ({ ...group, items: [] }));
  const rest = { key: 'more', label: 'More', items: [] };
  for (const row of rows ?? []) {
    (groups.find((group) => group.sources.includes(sourceOf(row))) ?? rest).items.push(row);
  }
  return [...groups, rest].filter((group) => group.items.length > 0).map(({ sources, ...group }) => group);
}

/**
 * Groups in two columns for a wide screen, in order: the first column takes
 * groups until it holds about half the rows, the second the rest. One group is
 * one column.
 */
export function groupColumns(groups) {
  const list = groups ?? [];
  const total = list.reduce((sum, group) => sum + group.items.length, 0);
  const columns = [[], []];
  let held = 0;
  let second = false;
  for (const group of list) {
    if (!second && columns[0].length > 0 && held + group.items.length / 2 > total / 2) second = true;
    columns[second ? 1 : 0].push(group);
    if (!second) held += group.items.length;
  }
  return columns.filter((column) => column.length > 0);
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

/**
 * Every row of a shelf small enough that its first page is all of it, each
 * with the name it is shown by: `[{ item, name }]`. Empty for a larger shelf
 * (its first rows are only a sample) and when a row has no name worth showing.
 */
export function wholeShelf(summary) {
  const items = summary?.items ?? [];
  if (!items.length || summary.total > items.length) return [];
  const rows = items.map((item) => ({ item, name: sampleName(item?.title ?? item?.label) }));
  return rows.every(({ item, name }) => name && (item?.id ?? item?.itemId)) ? rows : [];
}

/** The books and magazines, which the root lists beside the featured source's libraries and not among the others. */
export function isReadingSource(row) {
  return SOURCE_GROUPS[0].sources.includes(sourceOf(row));
}
/** A source of nothing but pages to read: there is nothing to play or shuffle in it. */
export const isPagesOnly = (source) => source === 'komga';
/** A shelf that answered and holds nothing. One whose read failed (`failed`) is not known to be empty. */
export function isEmptyShelf(summary) {
  return !!summary && !summary.failed && summary.total === 0;
}

/**
 * The browse path of a library's most recent arrivals, or null when `path` is
 * not a library (`plex/library/sections/6/all` → `plex/library/sections/6/recentlyAdded`).
 */
export function recentPathOf(path) {
  const match = /^\/?(plex\/library\/sections\/\d+)\/all\/?$/.exec(String(path ?? ''));
  return match ? `${match[1]}/recentlyAdded` : null;
}
