/**
 * The Library page: shelves grouped by what you do with them, drawn from the
 * household media config's `library` (media/library.yml, `$ref`'d from
 * media/config.yml).
 *
 * A shelf names content ids in `from`; where a thing is stored never decides
 * where it is found. A source is a library (`plex:<section>`, `abs:lib:<id>`,
 * `singalong:<set>`) or one of the household's own lists (`plex:playlists`,
 * `program:`, `watchlist:`, `menu:`), so curated lists are shelves like any other
 * and the config places them. Every library-level source the catalog knows that
 * no shelf names and `hidden` does not list lands on one "Other" shelf group, so
 * nothing goes missing.
 *
 * Pure: no I/O, no clock. The application layer reads the sources.
 *
 * @module content-catalog/domain/library/library
 */
import { normalizeKind, libraryKindsMap, resolveKindWithSource } from '../media/mediaKinds.mjs';

/** The title of the group that collects every source no shelf names. */
export const OTHER_GROUP_TITLE = 'Other';

/** How many covers a shelf's mosaic takes. */
export const COVER_COUNT = 4;

/**
 * Which registered sources hold libraries, and where they are.
 * - `children`: the source's root listing is its libraries (Plex sections,
 *   Audiobookshelf and Komga libraries, sing-along and read-along sets).
 * - `selfCategories`: a source in one of these registry categories is one
 *   library on its own (each Immich server).
 * Lists, programs, queries, apps, games, files and single-item sources are not
 * libraries; `youtube:` has no listing of its own.
 */
export const LIBRARY_DISCOVERY = Object.freeze({
  children: Object.freeze(['plex', 'abs', 'komga', 'singalong', 'readalong', 'starter']),
  selfCategories: Object.freeze(['gallery']),
});

const SHELF_KEY = /^[a-z0-9][a-z0-9_-]*$/i;
const PLEX_SECTION = /^plex:(?:library\/sections\/)?(\d+)(?:\/all)?\/?$/;
const PLEX_ITEM = /^plex:item:(\d+)$/;
const LEADING_ARTICLE = /^(the|a|an)\s+/i;
const SHELF_TITLES = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const SHELF_IDS = new Intl.Collator();
const DEFAULT_TAKE = 60;
const MAX_TAKE = 200;

/**
 * One spelling per library: `plex:6` and `plex:library/sections/6/all` are both
 * `plex:6` (a Plex section); a bare source name (`immich`) is `immich:`. One Plex
 * item (a collection, an artist) is `plex:item:<ratingKey>`: a shelf drawn by
 * subject ("LDS" films out of Movies) rather than by where things are stored.
 * @param {*} raw
 * @returns {string|null}
 */
export function canonicalLibraryId(raw) {
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  if (!id) return null;
  const plex = PLEX_SECTION.exec(id);
  if (plex) return `plex:${plex[1]}`;
  if (!id.includes(':')) return `${id}:`;
  return id;
}

/** The Plex section number a canonical id names, or null. */
export function plexSectionOf(id) {
  const match = /^plex:(\d+)$/.exec(String(id ?? ''));
  return match ? match[1] : null;
}

/**
 * Where a library is listed: its source and the local id the source lists.
 * A Plex section lists at `library/sections/<n>/all` (a bare number would be read
 * as a rating key).
 * @param {string} id - a canonical library id
 * @returns {{source: string, localId: string}}
 */
export function sourceAddress(id) {
  const section = plexSectionOf(id);
  if (section) return { source: 'plex', localId: `library/sections/${section}/all` };
  const item = PLEX_ITEM.exec(String(id ?? ''));
  if (item) return { source: 'plex', localId: item[1] };
  const colon = id.indexOf(':');
  return { source: id.slice(0, colon), localId: id.slice(colon + 1) };
}

/** The panels a Plex-section shelf can show, in order: key and fixed title (`all` takes the shelf's). */
export const SHELF_PANELS = Object.freeze([
  Object.freeze({ key: 'collections', title: 'Collections' }),
  Object.freeze({ key: 'all', title: null }),
  Object.freeze({ key: 'genres', title: 'Genres' }),
  Object.freeze({ key: 'decades', title: 'Decades' }),
]);

/**
 * Where a library's panel lists are read (its collections, genres and decades);
 * null when the library has none (only a Plex section has).
 * @param {string} id - a canonical library id
 * @returns {{source: 'plex', collections: string, genres: string, decades: string}|null}
 */
export function panelAddresses(id) {
  const section = plexSectionOf(id);
  if (!section) return null;
  const base = `library/sections/${section}`;
  return { source: 'plex', collections: `${base}/collections`, genres: `${base}/genre`, decades: `${base}/decade` };
}

/**
 * Genre or decade entries from several sources as one list. Each source's entry
 * keeps its own id (it lists that source's items); a title more than one source
 * has is told apart by its source's title, "Action (Documentaries)".
 * @param {Array<{sourceTitle: string|null, items: Object[]}>} perSource - in `from` order
 * @param {'asc'|'desc'} [order] - by title (genres A-Z, decades newest first)
 */
export function combinePanelEntries(perSource, order = 'asc') {
  const entries = perSource.flatMap(({ sourceTitle, items }, s) =>
    (Array.isArray(items) ? items : []).map((item) => ({ item, s, sourceTitle: text(sourceTitle) })));
  if (perSource.length < 2) return entries.map(({ item }) => item);
  const seen = new Map();
  for (const { item } of entries) {
    const key = (text(item?.title) ?? '').toLowerCase();
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const sign = order === 'desc' ? -1 : 1;
  return entries
    .sort((a, b) => sign * String(a.item?.title ?? '').localeCompare(String(b.item?.title ?? ''), undefined, { sensitivity: 'base', numeric: true })
      || a.s - b.s)
    .map(({ item, sourceTitle }) => {
      const shared = seen.get((text(item?.title) ?? '').toLowerCase()) > 1;
      return shared && sourceTitle ? { ...item, title: `${item.title} (${sourceTitle})`, label: `${item.title} (${sourceTitle})` } : item;
    });
}

/** The fewest collections that lead a shelf: fewer, and the shelf opens on all its items (Talks has one). */
export const LEADING_COLLECTIONS_MIN = 5;

/**
 * A shelf's panels, each `{key, title, count}`: in SHELF_PANELS order (collections
 * first) when it has at least LEADING_COLLECTIONS_MIN collections, else `all` first
 * and its few collections after it. An empty panel is left out (`all` stays, its
 * count null when no source could say).
 * @param {{title: string, allCount: number|null, collections: Object[], genres: Object[], decades: Object[]}} facts
 */
export function shelfPanels({ title, allCount, collections = [], genres = [], decades = [], only = null, titles = null, levels = null }) {
  const counts = { collections: collections.length, all: Number.isInteger(allCount) ? allCount : null, genres: genres.length, decades: decades.length };
  // `all` lists the shelf's first level: named by the shelf (panels.all), else that level's word
  // ("32 Series"), else the shelf's title. The others keep Plex's names unless the shelf renames them.
  const allTitle = titles?.all ?? (levels?.[0]?.many ? capital(levels[0].many) : title);
  const panels = SHELF_PANELS
    .filter(({ key }) => !only || only.includes(key))
    .filter(({ key }) => key === 'all' || counts[key] > 0)
    .map(({ key, title: own }) => ({ key, title: key === 'all' ? allTitle : (titles?.[key] ?? own), count: counts[key] }));
  if (counts.collections >= LEADING_COLLECTIONS_MIN) return panels;
  const all = panels.find((panel) => panel.key === 'all');
  return [all, ...panels.filter((panel) => panel !== all)];
}

/** The panel a request asks for when the shelf has it, else the first. */
export function pickPanel(panels, requested) {
  const want = typeof requested === 'string' ? requested.trim() : '';
  return panels.find((panel) => panel.key === want)?.key ?? panels[0]?.key ?? null;
}

/**
 * Where a library's newest items are listed, for a shelf's covers; null when the
 * source has no such order (its own listing is used, first items first).
 * @param {string} id - a canonical library id
 * @returns {{source: string, localId: string}|null}
 */
export function recentAddress(id) {
  const section = plexSectionOf(id);
  return section ? { source: 'plex', localId: `library/sections/${section}/all?sort=addedAt:desc` } : null;
}

function text(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** An art path under the media image folder, or null (absolute paths and `..` refused). */
function artPath(value) {
  const art = text(value);
  if (!art) return null;
  if (art.startsWith('/') || art.split('/').some((part) => part === '..')) return null;
  return art;
}

function idList(value, problems, where) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    const id = canonicalLibraryId(raw);
    if (!id) { problems.push(`${where}: "${raw}" is not a content id`); continue; }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * The `library` config, checked: groups in order with their shelves in order,
 * and `hidden`. What cannot be used is left out and named in `problems`.
 * @param {*} raw - media config `library`
 * @returns {{groups: Array<{title: string, shelves: Array<{key: string, title: string,
 *   word: string|null, kind: string|null, art: string|null, from: string[]}>}>,
 *   hidden: string[], problems: string[]}}
 */
export function readLibraryConfig(raw) {
  const problems = [];
  const config = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const hidden = idList(config.hidden, problems, 'hidden');
  const seen = new Set();
  const groups = [];
  for (const [g, group] of (Array.isArray(config.groups) ? config.groups : []).entries()) {
    const title = text(group?.title);
    if (!title) { problems.push(`groups[${g}] has no title`); continue; }
    const shelves = [];
    for (const [s, shelf] of (Array.isArray(group.shelves) ? group.shelves : []).entries()) {
      const where = `${title} shelves[${s}]`;
      const key = text(shelf?.key);
      if (!key || !SHELF_KEY.test(key)) { problems.push(`${where}: key "${shelf?.key ?? ''}" must be letters, digits, - or _`); continue; }
      if (seen.has(key)) { problems.push(`${where}: key "${key}" is used twice`); continue; }
      const shelfTitle = text(shelf.title);
      if (!shelfTitle) { problems.push(`${where}: "${key}" has no title`); continue; }
      const kind = normalizeKind(shelf.kind);
      if (shelf.kind != null && !kind) problems.push(`${where}: kind "${shelf.kind}" is not a media kind`);
      if (shelf.art != null && !artPath(shelf.art)) problems.push(`${where}: art "${shelf.art}" is not a path under the image folder`);
      const from = idList(shelf.from, problems, `${where} from`).filter((id) => {
        if (!hidden.includes(id)) return true;
        problems.push(`${where}: "${id}" is hidden and left off the shelf`);
        return false;
      });
      const { panels, panelTitles } = readPanels(shelf.panels, problems, where);
      const levels = readLevels(shelf.levels, problems, where);
      seen.add(key);
      shelves.push({
        key, title: shelfTitle, word: text(shelf.word), kind, art: artPath(shelf.art), from,
        ...(panels ? { panels } : {}), ...(panelTitles ? { panelTitles } : {}), ...(levels ? { levels } : {}),
      });
    }
    groups.push({ title, shelves });
  }
  if (config.lists != null) {
    problems.push('lists is not read: put a list source (plex:playlists, program:, watchlist:, menu:) in a shelf\'s from');
  }
  return { groups, hidden, problems };
}

/**
 * A shelf's `panels`: which of a Plex shelf's tabs it offers, and what each is called.
 * - a list (`[all]`): only those tabs, under their own names (Scripture: all only);
 * - a map (`{all: Series, collections: Curations, genres: off}`): every tab but those set
 *   `off` (or false), each named as given; a tab left out keeps its own name.
 * Left out: every tab, under its own name.
 * @returns {{panels: string[]|null, panelTitles: Object<string,string>|null}}
 */
export function readPanels(raw, problems = [], where = 'shelf') {
  if (raw == null) return { panels: null, panelTitles: null };
  const known = SHELF_PANELS.map((panel) => panel.key);
  const unknown = (keys) => {
    const bad = keys.filter((p) => !known.includes(p));
    if (bad.length) problems.push(`${where}: panels ${bad.map((p) => `"${p}"`).join(', ')} not one of ${known.join(', ')}`);
  };
  if (Array.isArray(raw)) {
    const asked = raw.map((p) => text(p)).filter(Boolean);
    unknown(asked);
    const good = asked.filter((p) => known.includes(p));
    return { panels: good.length ? good : null, panelTitles: null };
  }
  if (typeof raw !== 'object') {
    problems.push(`${where}: panels must be a list of tabs or a map of tab → title (or off)`);
    return { panels: null, panelTitles: null };
  }
  unknown(Object.keys(raw));
  const titles = {};
  const off = new Set();
  for (const [panel, value] of Object.entries(raw)) {
    if (!known.includes(panel)) continue;
    if (value === false || (typeof value === 'string' && value.trim().toLowerCase() === 'off')) off.add(panel);
    else if (text(value)) titles[panel] = text(value);
    else problems.push(`${where}: panels.${panel} must be a title or off`);
  }
  const panels = off.size ? known.filter((p) => !off.has(p)) : null;
  return { panels, panelTitles: Object.keys(titles).length ? titles : null };
}

/** The plural of a level word: "series" stays, "speech" → "speeches", "story" → "stories", else + s. */
export function pluralWord(word) {
  const w = String(word ?? '');
  if (/s$/i.test(w)) return w;
  if (/(x|z|ch|sh)$/i.test(w)) return `${w}es`;
  if (/[^aeiou]y$/i.test(w)) return `${w.slice(0, -1)}ies`;
  return `${w}s`;
}

/**
 * A shelf's `levels`: the word for what each level down holds, from the shelf's own rows
 * (L1) to the leaves. Each is a word ("series", "album", "song"), its plural made by
 * pluralWord, or `{one, many}` for a plural that rule gets wrong. Null when not set.
 * @returns {Array<{one: string, many: string}>|null}
 */
export function readLevels(raw, problems = [], where = 'shelf') {
  if (raw == null) return null;
  if (!Array.isArray(raw)) { problems.push(`${where}: levels must be a list of words`); return null; }
  const out = [];
  for (const [i, level] of raw.entries()) {
    const one = typeof level === 'string' ? text(level) : text(level?.one);
    if (!one) { problems.push(`${where}: levels[${i}] needs a word`); return out.length ? out : null; }
    const many = (typeof level === 'object' && text(level?.many)) || pluralWord(one);
    out.push({ one, many });
  }
  return out.length ? out : null;
}

const capital = (word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word);

/** Every shelf, in page order. */
export function shelvesOf(library) {
  return library.groups.flatMap((group) => group.shelves);
}

/**
 * The Plex sections the shelves give a kind: section number → kind. The first
 * shelf to name a section decides it.
 * @param {*} raw - media config `library` (raw or read)
 * @returns {Object<string,string>}
 */
export function shelfLibraryKinds(raw) {
  const library = raw?.problems ? raw : readLibraryConfig(raw);
  const kinds = {};
  for (const shelf of shelvesOf(library)) {
    if (!shelf.kind) continue;
    for (const id of shelf.from) {
      const section = plexSectionOf(id);
      if (section && !(section in kinds)) kinds[section] = shelf.kind;
    }
  }
  return kinds;
}

/**
 * `play_on_demand.library_kinds` with the shelves' kinds laid over it. A shelf's
 * kind wins for its Plex sections (a section id is matched before a library
 * title); `library_kinds` stays the answer for every library no shelf names.
 * With no shelf kinds the given value comes back as it was.
 * @param {Object|null|undefined} libraryKinds
 * @param {*} library - media config `library`
 * @returns {Object|null|undefined}
 */
export function withShelfKinds(libraryKinds, library) {
  const shelfKinds = shelfLibraryKinds(library);
  if (!Object.keys(shelfKinds).length) return libraryKinds;
  const base = libraryKinds && typeof libraryKinds === 'object' && !Array.isArray(libraryKinds) ? libraryKinds : {};
  const merged = {};
  for (const [key, value] of Object.entries(base)) {
    if (!(String(key).trim().toLowerCase() in shelfKinds)) merged[key] = value;
  }
  return Object.assign(merged, shelfKinds);
}

/**
 * The libraries a source's root listing holds, as `{id, title, item}`.
 * A Plex section is `plex:<n>`.
 * @param {string} source
 * @param {Object[]} rootItems
 */
export function librariesFromRoot(source, rootItems) {
  const out = [];
  for (const item of Array.isArray(rootItems) ? rootItems : []) {
    if (!item?.id || !text(item.title)) continue;
    if (item.itemType && item.itemType !== 'container') continue;
    // The installed catalog mixes library roots with individual shows and albums.
    if (source === 'starter' && item.metadata?.type !== 'library') continue;
    const section = source === 'plex' && item.metadata?.sectionId != null ? String(item.metadata.sectionId) : null;
    const id = section ? `plex:${section}` : canonicalLibraryId(item.id);
    if (id && id.startsWith(`${source}:`)) out.push({ id, title: item.title.trim(), item });
  }
  return out;
}

/**
 * The "Other" shelves: every discovered library no shelf names and `hidden` does
 * not list, in the order they were discovered. Each uses the library's own title.
 * @param {Array<{id: string, title: string, item?: Object}>} libraries
 * @param {ReturnType<typeof readLibraryConfig>} library
 * @param {Object|null} [libraryKinds] - `play_on_demand.library_kinds`
 */
export function otherShelves(libraries, library, libraryKinds = null) {
  const taken = new Set([...library.hidden, ...shelvesOf(library).flatMap((shelf) => shelf.from)]);
  const kinds = libraryKindsMap(libraryKinds);
  const out = [];
  for (const { id, title, item } of libraries) {
    if (taken.has(id)) continue;
    taken.add(id);
    const resolved = item ? resolveKindWithSource(item, kinds).kind : 'unknown';
    out.push({ key: id, title, word: null, kind: resolved === 'unknown' ? null : resolved, art: null, from: [id] });
  }
  return out;
}

/**
 * Up to `max` covers, taken in turn from each source's newest, without repeats.
 * @param {string[][]} perSource
 * @param {number} [max]
 */
export function pickCovers(perSource, max = COVER_COUNT) {
  const lists = perSource.map((list) => (Array.isArray(list) ? list.filter((url) => typeof url === 'string' && url) : []));
  const out = [];
  for (let i = 0; out.length < max && lists.some((list) => i < list.length); i += 1) {
    for (const list of lists) {
      if (out.length >= max) break;
      if (i < list.length && !out.includes(list[i])) out.push(list[i]);
    }
  }
  return out;
}

/** The title a shelf sorts by: the source's sort title, else the title without a leading article. */
export function sortTitle(item) {
  const own = text(item?.metadata?.titleSort);
  if (own) return own;
  return (text(item?.title) ?? '').replace(LEADING_ARTICLE, '');
}

/** A shelf's items from several sources as one list, by title. */
export function sortShelfItems(items) {
  // Leave missing entries unwrapped so Array.sort still puts them last.
  const keyed = Array.from(items, (item) => item === undefined ? undefined : { item, title: sortTitle(item) });
  keyed.sort((a, b) => SHELF_TITLES.compare(a.title, b.title)
    || SHELF_IDS.compare(String(a.item?.id ?? ''), String(b.item?.id ?? '')));
  return keyed.map((entry) => entry?.item);
}

/**
 * Whether a shelf's sources hold only leaves (songs, tracks) and nothing to
 * browse into: at least one item, none of them a container. Such a shelf shows
 * its sources as albums (sourceAlbum) rather than every leaf in one list.
 * @param {Object[][]} lists - each answering source's items
 */
export function holdsOnlyLeaves(lists) {
  const items = lists.flat();
  return items.length > 0 && items.every((item) => item?.itemType === 'leaf');
}

/** The title the items give their parent `id` (relations tree, else parentTitle). */
function parentTitleOf(items, id) {
  for (const item of items) {
    const tree = item?.metadata?.relations?.tree ?? item?.relations?.tree;
    const node = Array.isArray(tree) ? tree.find((n) => n?.role === 'parent' && n.id === id) : null;
    const title = text(node?.title) ?? (item?.metadata?.parentId === id ? text(item.metadata.parentTitle) : null);
    if (title) return title;
  }
  return null;
}

/**
 * One source of a leaf-only shelf as an album: its id, the title its items give
 * it (else its local id in Title Case), the cover its items use, and how many it
 * holds.
 * @param {string} id - a canonical library id, e.g. `singalong:hymn`
 * @param {Object[]} items - the source's items
 * @returns {{id: string, localId: string, title: string, itemType: 'container',
 *   thumbnail: string|null, childCount: number, metadata: Object}}
 */
export function sourceAlbum(id, items) {
  const { localId } = sourceAddress(id);
  const fallback = localId.split('/').filter(Boolean).pop() ?? id;
  const title = parentTitleOf(items, id) ?? (fallback.charAt(0).toUpperCase() + fallback.slice(1));
  const thumbnail = items.map((item) => text(item?.thumbnail) ?? text(item?.image)).find(Boolean) ?? null;
  return { id, localId, title, itemType: 'container', thumbnail, childCount: items.length, metadata: { itemCount: items.length } };
}

/**
 * `?page=&take=` (page from 1), or `?skip=&take=` as the list route reads it.
 * `take` defaults to 60 and is held to 200.
 * @returns {{skip: number, take: number, page: number}}
 */
export function shelfPage(query = {}) {
  const int = (value) => (/^\d+$/.test(String(value ?? '').trim()) ? Number.parseInt(value, 10) : null);
  const take = Math.min(MAX_TAKE, Math.max(1, int(query.take) ?? DEFAULT_TAKE));
  const skipGiven = int(query.skip);
  if (skipGiven !== null && query.page === undefined) {
    return { skip: skipGiven, take, page: Math.floor(skipGiven / take) + 1 };
  }
  const page = Math.max(1, int(query.page) ?? 1);
  return { skip: (page - 1) * take, take, page };
}

/**
 * The kind of an item on a shelf: its own label or declared kind first, then the
 * shelf's kind, then what its library and source say (as `library_kinds` does).
 * @param {Object} item
 * @param {Map<string,string>} kinds - libraryKindsMap of the effective library kinds
 * @param {string|null} shelfKind
 */
export function shelfItemKind(item, kinds, shelfKind) {
  const resolved = resolveKindWithSource(item, kinds);
  if (resolved.from === 'label' || resolved.from === 'declared') return resolved.kind;
  return shelfKind ?? resolved.kind;
}

const effectivePlayOnDemand = new WeakMap();

/**
 * The media config's `play_on_demand` with `library_kinds` read through the
 * shelves (withShelfKinds). The one way every reader of `library_kinds` gets it:
 * the queue, the play route, the list and queue answers, the audio libraries and
 * prewarm. The answer is the same object for the same config, so a reader that
 * caches by identity keeps its cache until the config reloads.
 * @param {Object|null|undefined} mediaConfig - the household media config
 * @returns {Object|null}
 */
export function playOnDemandWithShelfKinds(mediaConfig) {
  if (!mediaConfig || typeof mediaConfig !== 'object') return null;
  if (effectivePlayOnDemand.has(mediaConfig)) return effectivePlayOnDemand.get(mediaConfig);
  const playOnDemand = mediaConfig.play_on_demand ?? null;
  const kinds = withShelfKinds(playOnDemand?.library_kinds, mediaConfig.library);
  const answer = kinds === playOnDemand?.library_kinds
    ? playOnDemand
    : { ...(playOnDemand ?? {}), library_kinds: kinds };
  effectivePlayOnDemand.set(mediaConfig, answer);
  return answer;
}

/** `library_kinds` as every reader should see it (playOnDemandWithShelfKinds). */
export function mediaLibraryKinds(mediaConfig) {
  return playOnDemandWithShelfKinds(mediaConfig)?.library_kinds ?? null;
}

export default {
  OTHER_GROUP_TITLE, COVER_COUNT, LIBRARY_DISCOVERY, canonicalLibraryId, plexSectionOf, sourceAddress,
  recentAddress, SHELF_PANELS, panelAddresses, combinePanelEntries, shelfPanels, pickPanel, readLibraryConfig, shelvesOf, shelfLibraryKinds, withShelfKinds, librariesFromRoot,
  otherShelves, pickCovers, sortTitle, sortShelfItems, holdsOnlyLeaves, sourceAlbum, shelfPage, shelfItemKind,
  playOnDemandWithShelfKinds, mediaLibraryKinds,
};
