// Browse headers (owner report 2026-11-27): what a person, show, season, album
// or collection page says about itself, and how a page names its parents.
// Pure — the view (BrowseHeader.jsx, DetailView.jsx) renders these words and
// links; nothing here fetches. Field names follow the info API
// (`GET /api/v1/info/:source/:id`, PlexAdapter container metadata).
import { formatDuration } from "../search/resultPresentation.js";
import { contentIdToBrowsePath } from "./browsePath.js";
import { artShapeOf } from "./artShape.js";
import { textLibraryPageOf } from "./textLibraryPage.js";
import { kindLabel, isBook, unitWords, wordsOf } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";

const PROXY_THUMB = (ratingKey) => `/api/v1/proxy/plex/library/metadata/${ratingKey}/thumb`;

/** The item's own source: its `source`, else its id's prefix, else Plex. */
function sourceOf(item) {
  if (item?.source) return String(item.source);
  const id = String(item?.id ?? '');
  return id.includes(':') ? id.split(':')[0] : 'plex';
}

/** A parent key as a content id in the item's own source (a part's book is `<source>:…`). */
function qualifiedIn(source, key) {
  const value = String(key);
  return value.includes(':') ? value : `${source}:${value}`;
}

function typeOf(item) {
  return String(item?.type ?? item?.metadata?.type ?? '').toLowerCase() || null;
}

const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const sameWords = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

function count(n, one, many = `${one}s`) {
  const value = Number(n);
  if (!Number.isFinite(value) || value <= 0) return null;
  return `${value} ${value === 1 ? one : many}`;
}

/** The kind of page in one word: Author, Artist, Book, Album, TV Show, Season, … */
export function headerKind(item) {
  return kindLabel(item);
}

/**
 * Key facts, in reading order: kind, year, content rating, up to three
 * genres, countries (people), counts. `itemCount` is the listed total when
 * the item does not carry its own count (Plex artists); `durationSeconds` is
 * a book's length when it is one file. With the server's words a count of
 * playable items is in their unit ("31 lessons") and a show's rows in its
 * parent word ("3 courses"); a list of neither counts items.
 */
export function headerFacts(item, { itemCount = null, durationSeconds = null, unwatched = null } = {}) {
  if (!item) return [];
  const m = item.metadata ?? {};
  const type = typeOf(item);
  const unit = unitWords(item);
  const facts = [headerKind(item)];
  if (m.year) facts.push(String(m.year));
  if (m.contentRating) facts.push(String(m.contentRating));
  if (type === 'artist' && Array.isArray(m.countries) && m.countries.length) facts.push(m.countries.slice(0, 2).join(', '));
  if (Array.isArray(m.genres) && m.genres.length) facts.push(m.genres.slice(0, 3).join(', '));
  if (type === 'show') {
    facts.push(count(m.seasonCount, wordsOf(item)?.parent || 'season'));
    facts.push(count(m.leafCount ?? m.childCount, ...(unit ?? ['episode'])));
  } else if (type === 'season') {
    facts.push(count(m.leafCount ?? m.childCount, ...(unit ?? ['episode'])));
  } else if (type === 'artist') {
    facts.push(count(m.childCount || itemCount, ...(unit ?? [isBook(item) ? 'book' : 'album'])));
  } else if (type === 'album') {
    const length = formatDuration(durationSeconds);
    facts.push(length ?? (isBook(item) ? null : count(m.leafCount ?? m.childCount, ...(unit ?? ['track']))));
  } else {
    facts.push(count(m.childCount || itemCount, ...(unit ?? ['item'])));
  }
  if ((type === 'show' || type === 'season') && Number.isFinite(unwatched)) facts.push(unwatched > 0 ? `${unwatched} unwatched` : 'All watched');
  return facts.filter(Boolean);
}

/**
 * The header picture's shape: round for a person, square for a record, a book or a
 * list, and for whatever the server says has a square picture; else null (a poster).
 */
export function headerShape(item) {
  const type = typeOf(item);
  if (type === 'artist' || type === 'author') return 'round';
  if (['album', 'book', 'collection', 'playlist'].includes(type)) return 'square';
  return wordsOf(item) && artShapeOf(item) === 'square' ? 'square' : null;
}

/** The header picture: the poster/thumb, else the background art. */
export function headerArt(item) {
  const art = item?.thumbnail || item?.image || item?.metadata?.art || null;
  // A library has the server's stock drawing of its kind, not a picture of its own.
  return art && /\/:\/resources\//.test(String(art)) ? null : art;
}

/**
 * The one parent worth a link from this page: a track's author/artist, an
 * album's artist, an episode's or a season's show. Null for top-level items.
 */
export function parentOf(item) {
  if (!item) return null;
  const m = item.metadata ?? {};
  const type = typeOf(item);
  const person = isBook(item) ? 'Author' : 'Artist';
  const source = sourceOf(item);
  const link = (ratingKey, title, role) => (ratingKey && title
    ? { contentId: qualifiedIn(source, ratingKey), title, role, thumbnail: source === 'plex' ? PROXY_THUMB(ratingKey) : null }
    : null);
  if (type === 'track') return link(m.artistId ?? m.grandparentId, m.artist ?? m.grandparentTitle, person);
  if (type === 'album') return link(m.parentRatingKey ?? m.parentId, m.parentTitle, person);
  if (type === 'episode') return link(m.grandparentId ?? m.grandparentRatingKey, m.grandparentTitle, 'Show');
  if (type === 'season') return link(m.parentRatingKey ?? m.parentId, m.parentTitle, 'Show');
  return null;
}

/** An id a page opens by: a source, a colon, its own id (never a photo library's id for a person). */
const CONTENT_ID = /^[a-z][a-z0-9_-]*:.+/i;
const contentIdOf = (value) => (typeof value === 'string' && CONTENT_ID.test(value) ? value : null);
const listOf = (value) => (Array.isArray(value) ? value.filter((entry) => entry && typeof entry === 'object') : []);
const parentNode = (item) => listOf(item?.relations?.tree).find((node) => node.role === 'parent') ?? null;

/** A season with no name but its number, which places nothing without its show. */
const NUMBERED_SEASON = /^(?:season|series)\s+(\d+)$/i;

/** An ordinal that says its season's number: "S1 E3". */
const SAYS_SEASON = /^S\d+ E\d+$/;

/** The kind of container an item is directly in ("season", "album"), or null. */
export function parentKindOf(item) {
  return parentNode(item)?.kind ?? null;
}

/** The title of the show an item is in, or ''. */
export function showTitleOf(item) {
  const title = listOf(item?.relations?.tree).find((node) => node.kind === 'show')?.title;
  return typeof title === 'string' ? title.trim() : '';
}

/**
 * What the item is in, by name: its container's title. A numbered season gives way to its
 * show ("Harbor Lane"), and is named after it only past the first and where the ordinal
 * does not say its number ("Morning Stretch · Season 2"). '' with nothing to name.
 */
export function containerTitleOf(item) {
  const parent = parentNode(item)?.title;
  const title = typeof parent === 'string' ? parent.trim() : '';
  const season = NUMBERED_SEASON.exec(title);
  if (!season) return title;
  const show = showTitleOf(item);
  if (SAYS_SEASON.test(wordsOf(item)?.ordinal ?? '')) return show;
  return show && Number(season[1]) !== 1 ? `${show} · ${title}` : show || title;
}

/**
 * Where a playable item stands: "How to Listen · Lesson 2 of 31", "Harbor Lane · S1 E3",
 * "Lake Day · Jul 4, 2024", a film's year. Its container's title is left out where it only repeats
 * the item's own title, its place or its unit, and a length is never said (the facts
 * line says it). Null for a container, and without the server's words.
 *
 * `showLinked`: the page links the show beside this line, so an episode of a numbered
 * season is "S1 E3" alone.
 */
export function placeLine(item, { showLinked = false } = {}) {
  const terms = wordsOf(item);
  if (!terms) return null;
  const ordinal = typeof terms.ordinal === 'string' ? terms.ordinal.trim() : '';
  if (terms.kind === 'film') return ordinal.split(' · ').find((part) => /^\d{4}$/.test(part)) ?? null;
  let title = containerTitleOf(item);
  // The only part of a work is the work: "Chapter 1 of 1" places nothing.
  const place = / 1 of 1$/.test(` ${ordinal}`) ? '' : ordinal;
  // With no place of its own, a container that has a page is named by its link.
  if (!place) return title && !contentIdOf(parentNode(item).id) && !sameWords(title, item.title) ? title : null;
  if (sameWords(title, item.title) || sameWords(title, terms.units)) title = '';
  if (showLinked && SAYS_SEASON.test(ordinal) && sameWords(title, showTitleOf(item))) title = '';
  return [title, place].filter(Boolean).join(' · ');
}

/**
 * Who made the item: its own makers, each once, with the page of any that has one.
 * Whoever owns its container is a link (`goToOf`), never the person; "Various Artists"
 * is nobody.
 * @returns {{label: string|null, names: Array<{name: string, contentId: string|null}>}|null}
 */
export function personOf(item) {
  if (!item?.terms) return null;
  const makers = listOf(item.relations?.credits).filter((credit) => credit.role === 'maker'
    && typeof credit.name === 'string' && credit.name.trim() && !sameWords(credit.name, 'Various Artists'));
  if (!makers.length) return null;
  const names = [];
  for (const { name, id } of makers) {
    if (!names.some((known) => sameWords(known.name, name))) names.push({ name: name.trim(), contentId: contentIdOf(id) });
  }
  // The kind's own word ("Author") before the source's, which knows only its default ("Artist").
  return { label: wordsOf(item)?.roles?.maker || makers[0].label || null, names };
}

/** The makers as one line: "Ada Quill & Mara Fenwick". */
export function personLine(person) {
  return person ? person.names.map(({ name }) => name).join(' & ') : '';
}

/** What a container in the item's tree is called, or null where only a raw kind would be left to say. */
function nodeRole(node, item) {
  const { terms } = item;
  const words = wordsOf(item);
  const parent = node.role === 'parent';
  switch (node.kind) {
    case 'show': return 'Show';
    case 'season': return capitalize((parent && words?.parent) || 'season');
    case 'album': return capitalize((parent && words?.collection) || 'album');
    case 'collection': return parent && words?.collection ? capitalize(words.collection) : null;
    case 'artist': {
      const roles = terms.roles ?? {};
      if (words?.kind === 'music' && !node.compilation && typeOf(item) === 'album') return roles.maker ?? 'Artist';
      return roles.owner ?? roles.maker ?? 'Artist';
    }
    default: return node.kind && node.kind === terms.parent ? capitalize(node.kind) : null;
  }
}

/** The containers an item is in that have a page, nearest first, each once. */
function linksOf(item) {
  const tree = listOf(item?.relations?.tree);
  if (!item?.terms || !tree.length) return [parentOf(item)].filter(Boolean);
  const links = [];
  for (const node of tree) {
    const contentId = (node.role === 'parent' && textLibraryPageOf(item.id)) || contentIdOf(node.id);
    if (!contentId || !node.title || links.some((link) => link.contentId === contentId)) continue;
    const plexKey = /^plex:(\d+)$/.exec(contentId)?.[1];
    links.push({ contentId, title: node.title, role: nodeRole(node, item), kind: node.kind ?? null, thumbnail: plexKey ? PROXY_THUMB(plexKey) : null });
  }
  return links;
}

/**
 * What a page links to and who it names: `links` are the containers the item is in,
 * `person` its makers. A container that is also the one maker is a link under the maker's
 * own label; with several makers the person line has the link.
 *
 * `shown` (Browse only) are the content ids the breadcrumb links to. There the parent chip
 * (`parentOf`: the artist, author or show) is always first, whatever the breadcrumb names,
 * and any other container is a link only where neither has it. Without `shown`, every link.
 */
export function goToOf(item, shown = null) {
  const person = personOf(item);
  let links = linksOf(item);
  const made = person?.names.length === 1 ? links.find((link) => link.contentId === person.names[0].contentId) : null;
  if (made) links = links.map((link) => (link === made ? { ...link, role: person.label ?? link.role } : link));
  else if (person) links = links.filter((link) => !person.names.some(({ contentId }) => contentId === link.contentId));
  if (shown) {
    const parent = parentOf(item);
    const chip = links.find((link) => link.contentId === parent?.contentId) ?? parent;
    links = [chip, ...links.filter((link) => link !== chip && !shown.includes(link.contentId))].filter(Boolean);
  }
  return { links, person: made ? null : person };
}

/**
 * Breadcrumb ancestors for a page opened by its address (no in-app trail):
 * the content's own parents, outermost first. Never a library and never the
 * app area the person came from.
 */
export function ancestorsOf(item) {
  if (!item) return [];
  const m = item.metadata ?? {};
  const type = typeOf(item);
  const source = sourceOf(item);
  const at = (ratingKey, title) => (ratingKey && title ? { contentId: qualifiedIn(source, ratingKey), title } : null);
  let chain = [];
  if (type === 'track') chain = [at(m.artistId ?? m.grandparentId, m.artist ?? m.grandparentTitle), at(m.albumId ?? m.parentId, m.album ?? m.parentTitle)];
  else if (type === 'episode') chain = [at(m.grandparentId ?? m.grandparentRatingKey, m.grandparentTitle), at(m.parentId ?? m.parentRatingKey, m.parentTitle)];
  else if (type === 'album' || type === 'season') chain = [at(m.parentRatingKey ?? m.parentId, m.parentTitle)];
  return chain.filter(Boolean);
}

/**
 * A show with exactly one season lists that season's episodes under the show
 * header (one tap fewer than opening "Season 1"). Only on a complete list.
 */
export function soleSeasonOf(container, items, total) {
  if (typeOf(container) !== 'show' || !Array.isArray(items) || items.length !== 1 || total !== 1) return null;
  const only = items[0];
  return typeOf(only) === 'season' ? only : null;
}

/** `plex:457029` → `plex/457029` (a browse path). */
export function pathFor(contentId) {
  return contentIdToBrowsePath(contentId);
}

/** `plex/457029` → `plex:457029`; null for a source root or the catalog root. */
export function contentIdFromPath(path) {
  const parts = String(path ?? '').split('/').filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[0]}:${parts.slice(1).join('/')}`;
}

/** The plural the rows of a section share, by the server's words; null without. */
function sharedPlural(rows, word) {
  const plurals = new Set(rows.map((row) => wordsOf(row)?.[word] ?? null));
  const [plural] = plurals;
  return plurals.size === 1 && plural ? capitalize(plural) : null;
}

const SECTION_ORDER = [
  ['album', (book, rows) => sharedPlural(rows, 'collections') ?? (book ? 'Books' : 'Albums')],
  ['show', () => 'Shows'],
  ['movie', () => 'Movies'],
  ['season', () => 'Seasons'],
  ['episode', () => 'Episodes'],
  ['track', (book, rows) => sharedPlural(rows, 'units') ?? (book ? 'Chapters' : 'Tracks')],
];

/**
 * A person or artist page lists its items by kind (jellyfin study rec 4,
 * owner-approved 2026-11-27): "Books (14)", "Audiobooks (3)", in a fixed
 * order, natural order within each, empty kinds left out. Null for any other
 * page (a show lists its seasons as they come).
 */
export function sectionsFor(container, items) {
  if (typeOf(container) !== 'artist' || !Array.isArray(items) || items.length === 0) return null;
  const book = isBook(container);
  const groups = new Map();
  for (const row of items) {
    const type = typeOf(row) ?? 'other';
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push(row);
  }
  const known = SECTION_ORDER.filter(([type]) => groups.has(type))
    .map(([type, label]) => ({ key: type, label: label(book, groups.get(type)), items: groups.get(type) }));
  const rest = [...groups.entries()].filter(([type]) => !SECTION_ORDER.some(([t]) => t === type))
    .flatMap(([, rows]) => rows);
  if (rest.length) known.push({ key: 'other', label: `More from this ${wordsOf(container)?.collection ?? (book ? 'author' : 'artist')}`, items: rest });
  return known;
}

/**
 * Watch state of a listed leaf (jellyfin study rec 11, owner-approved
 * 2026-11-27): `watched` at 90 % or a watched mark, `partial` with the time
 * left, else null. `watchProgress` on list rows is a percentage.
 */
export function watchState(row) {
  if (!row || row.itemType === 'container') return null;
  const pct = Number(row.watchProgress ?? row.metadata?.watchProgress);
  const reading = row.mediaType === 'document';
  if (row.watched === true || (Number.isFinite(pct) && pct >= 90)) return reading ? { kind: 'watched', word: 'Read' } : { kind: 'watched' };
  const duration = Number(row.duration ?? row.metadata?.duration);
  // Of something to read, the place is a page and the length its pages.
  const page = Number(row.watchSeconds ?? row.metadata?.watchSeconds);
  if (reading) return page > 0 && duration > 0 ? { kind: 'partial', place: `Page ${page} of ${duration}` } : null;
  if (Number.isFinite(pct) && pct > 0 && Number.isFinite(duration) && duration > 0) {
    return { kind: 'partial', leftSeconds: Math.round(duration * (1 - pct / 100)) };
  }
  return null;
}

/** "Watched · Episode · 12 min", "Episode · 12 min · 9 min left". */
export function watchedSubtitle(base, state) {
  if (!state) return base;
  const { word = 'Watched' } = state;
  if (state.kind === 'watched') return base ? `${word} · ${base}` : word;
  if (state.place) return [base, state.place].filter(Boolean).join(' · ');
  const left = formatDuration(state.leftSeconds);
  return left ? [base, `${left} left`].filter(Boolean).join(' · ') : base;
}

/** How many listed episodes are not yet watched, on a complete list of leaves; null otherwise. */
export function unwatchedCount(items, total) {
  if (!Array.isArray(items) || !items.length || items.length !== total) return null;
  if (!items.every((row) => String(row.type ?? row.metadata?.type) === 'episode')) return null;
  return items.filter((row) => watchState(row)?.kind !== 'watched').length;
}

/**
 * An episode row on a show or season page (2026-11-27): the library name is
 * noise there, so "E3 · 12 min · 9 min left" / "E3 · 12 min · Watched". A row the
 * server calls something else says that: "Lesson 3 · 12 min".
 */
export function episodeSubtitle(row) {
  const index = Number(row?.itemIndex ?? row?.index ?? row?.metadata?.itemIndex);
  const terms = wordsOf(row);
  const unit = terms && terms.kind !== 'show' && terms.unit ? `${capitalize(terms.unit)} ` : 'E';
  const parts = [Number.isFinite(index) && index > 0 ? `${unit}${index}` : null];
  const duration = Number(row?.duration ?? row?.metadata?.duration);
  parts.push(formatDuration(duration));
  const state = watchState(row);
  if (state?.kind === 'watched') parts.push('Watched');
  else if (state?.kind === 'partial' && (!Number.isFinite(duration) || state.leftSeconds < duration - 60)) {
    const left = formatDuration(state.leftSeconds);
    if (left) parts.push(`${left} left`);
  }
  return parts.filter(Boolean).join(' · ');
}

/** True for a show or season page, where episode rows drop the library name. */
export function isEpisodePage(item) {
  return ['show', 'season'].includes(typeOf(item));
}

/**
 * The header's summary: the item's own, else (a show) the first listed
 * season's (2026-11-27: shows often carry none). Null when nothing has one.
 */
export function headerSummary(item, rows = [], extra = []) {
  const own = item?.description || item?.metadata?.summary || item?.summary;
  if (own) return own;
  if (typeOf(item) !== 'show') return null;
  const season = [...extra, ...(rows ?? [])].find((row) => typeOf(row) === 'season' && (row.summary || row.metadata?.summary));
  return season ? (season.summary || season.metadata.summary) : null;
}

/**
 * A container whose only child is itself (a one-file audiobook: the album
 * and its single track share the title) needs no list under its header.
 */
export function onlyChildIsSelf(item, items, total) {
  if (!item || !Array.isArray(items) || items.length !== 1 || total !== 1) return false;
  if (!['album', 'collection', 'playlist'].includes(typeOf(item))) return false;
  const norm = (s) => String(s ?? '').trim().toLowerCase();
  return norm(items[0].title) === norm(item.title);
}
