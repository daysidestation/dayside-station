import { normalizeText } from "./RelevanceScoringService.mjs";

/**
 * Which search results lead, by what kind of thing the words name. Title matching says how
 * well a title fits; this says what a person typing the words is likeliest to want: typing
 * the name of a whole collection means the collection, before any one item in it.
 *
 * Pure: ordering, the words of a top row, and the order of the groups below.
 */

export const TOP_RESULTS = 5;
const MAX_PER_KIND = 2;
const MIN_GROUP_SIZE = 3;

const OWN_LISTS = new Set(['program', 'query', 'watchlist']);
const GROUP_KINDS = new Set(['collection', 'genre', 'artist', 'author', 'show', 'periodical', 'playlist', 'textcollection', 'season']);
/** Never sent to a decision provider, and last on screen: folders, pictures, screens. */
const PRIVATE_OR_PLUMBING = new Set(['menu', 'file', 'photo', 'game']);

/** Kinds with the same exact name: the wider thing first, a person before a show about them. */
const EXACT_ORDER = ['collection', 'genre', 'artist', 'author', 'textcollection', 'show', 'periodical', 'playlist', 'movie', 'album', 'book', 'season'];

/** Steps of the order, first shown first. */
export const STEP = Object.freeze({
  DIRECT: 0, OWN_LIST: 1, EXACT: 2, EXACT_PLAYLIST: 3, GROUP: 4, SINGLE: 5, LIST_WITH_ITEM: 6, PLUMBING: 7,
});

export function kindOf(item) {
  const meta = item?.metadata ?? {};
  const type = meta.type ?? item?.type;
  const source = String(item?.source ?? '');
  if (source === 'files' || source === 'canvas') return 'file';
  if (/photos|immich/.test(source)) return 'photo';
  if (source === 'retroarch') return 'game';
  if (source === 'query') return 'query';
  if (source === 'abs') return ['author', 'ebook'].includes(type) ? type : 'book';
  if (source === 'komga') return { series: 'periodical', document: 'document' }[type] ?? 'issue';
  if (meta.textKind) {
    if (meta.textKind === 'poem' && item.itemType === 'container') return 'textcollection';
    return meta.textKind;
  }
  if (/audiobook/i.test(meta.librarySectionTitle ?? '')) {
    if (type === 'album') return 'book';
    if (type === 'artist') return 'author';
  }
  return type ?? 'other';
}

export function sizeOf(item) {
  return item?.childCount || item?.metadata?.childCount || 0;
}

export function isShareable(kind) {
  return !PRIVATE_OR_PLUMBING.has(kind);
}

/** The words name this whole thing: by its own name, or a genre by another word for it. */
function namesIt(item, query) {
  return normalizeText(item.title) === query || item.metadata?.match?.kind === 'synonym';
}

function isTiny(item, kind) {
  return (kind === 'collection' || kind === 'genre') && sizeOf(item) < MIN_GROUP_SIZE;
}

function stepOf(item, kind, query, broad) {
  if (item.score >= 10000 || item.metadata?.match?.kind === 'reference') return STEP.DIRECT;
  if (PRIVATE_OR_PLUMBING.has(kind)) return STEP.PLUMBING;
  const title = normalizeText(item.title);
  const exact = title === query;
  if (OWN_LISTS.has(kind)) {
    if (exact || item.metadata?.match?.kind === 'listKeyword') return STEP.OWN_LIST;
    return ` ${title} `.includes(` ${query} `) ? STEP.GROUP : STEP.LIST_WITH_ITEM;
  }
  if (exact && broad && kind === 'playlist') return STEP.EXACT_PLAYLIST;
  const tiny = isTiny(item, kind);
  if (!tiny && broad && GROUP_KINDS.has(kind) && namesIt(item, query)) return STEP.EXACT;
  if (exact && !broad) return STEP.EXACT;
  // A collection of one film is no wider than the film.
  return GROUP_KINDS.has(kind) && !tiny ? STEP.GROUP : STEP.SINGLE;
}

function exactOrder(kind) {
  const at = EXACT_ORDER.indexOf(kind);
  // A document comes after anything to watch or hear of the same name.
  if (kind === 'document') return EXACT_ORDER.length + 1;
  return at === -1 ? EXACT_ORDER.length : at;
}

/**
 * Results in the rules' order.
 * @param {Object[]} items - Scored results (`score`)
 * @param {string} text - The typed words
 * @returns {{ broad: boolean, ranked: Array<{item: Object, kind: string, step: number}> }}
 *   `broad`: a collection or genre has exactly the typed name.
 */
export function rankByIntent(items, text) {
  const query = normalizeText(text);
  const entries = items.map((item, index) => ({ item, index, kind: kindOf(item) }));
  const broad = entries.some(({ item, kind }) => (kind === 'collection' || kind === 'genre')
    && normalizeText(item.title) === query && !isTiny(item, kind));
  for (const entry of entries) entry.step = stepOf(entry.item, entry.kind, query, broad);
  entries.sort((a, b) => (a.step - b.step)
    || (a.step === STEP.EXACT
      ? exactOrder(a.kind) - exactOrder(b.kind) || sizeOf(b.item) - sizeOf(a.item)
      : (b.item.score ?? 0) - (a.item.score ?? 0))
    || (a.index - b.index));
  return { broad, ranked: entries.map(({ item, kind, step }) => ({ item, kind, step })) };
}

/** The rules' order with a judge's fit applied inside each step; nothing changes step. */
export function applyFits(ranked, fits) {
  if (!fits) return ranked;
  return ranked
    .map((entry, index) => ({ entry, index, fit: fits.get(entry.item.id) ?? -1 }))
    .sort((a, b) => (a.entry.step - b.entry.step) || (b.fit - a.fit) || (a.index - b.index))
    .map(({ entry }) => entry);
}

/** The leading rows: near-duplicates once (a playable list over its menu), two of a kind at most. */
export function topOf(ranked, limit = TOP_RESULTS) {
  const names = new Set();
  const perKind = new Map();
  const top = [];
  for (const entry of ranked) {
    if (top.length >= limit) break;
    if (entry.step === STEP.PLUMBING && top.length > 0) break;
    const family = OWN_LISTS.has(entry.kind) || entry.kind === 'menu' ? 'list' : entry.kind;
    const name = `${family}|${normalizeText(entry.item.title)}`;
    const count = perKind.get(entry.kind) ?? 0;
    if (names.has(name) || count >= MAX_PER_KIND) continue;
    names.add(name);
    perKind.set(entry.kind, count + 1);
    top.push(entry);
  }
  return top;
}

const DOMAIN_OF = {
  movie: 'watch', show: 'watch', season: 'watch', episode: 'watch', clip: 'watch', video: 'watch',
  artist: 'music', album: 'music', track: 'music', playlist: 'music',
  book: 'book', author: 'book', ebook: 'book', periodical: 'book', issue: 'book', document: 'book',
  hymn: 'text', poem: 'text', talk: 'text', scripture: 'text', textcollection: 'text',
  program: 'list', query: 'list', watchlist: 'list',
};

export function domainOf(kind, item) {
  if (kind === 'collection' || kind === 'genre') return item?.metadata?.librarySectionType === 'artist' ? 'music' : 'watch';
  if (kind === 'playlist' && item?.metadata?.playlistType === 'video') return 'watch';
  return DOMAIN_OF[kind] ?? null;
}

const GROUP_TITLES = {
  collection: 'Collections and genres', genre: 'Collections and genres',
  movie: 'Movies', show: 'Shows', season: 'Shows', episode: 'Episodes',
  artist: 'Artists', album: 'Albums', track: 'Songs', playlist: 'Playlists',
  book: 'Books', author: 'Books', ebook: 'Books',
  periodical: 'Magazines and comics', issue: 'Magazines and comics', document: 'Documents',
  hymn: 'Hymns and poems', poem: 'Hymns and poems', textcollection: 'Hymns and poems', talk: 'Talks', scripture: 'Scripture',
  program: 'Our lists', query: 'Our lists', watchlist: 'Our lists', menu: 'Our lists',
  photo: 'Photos', game: 'Games', file: 'Files',
};

/** The heading a result goes under, below the top results. */
export function groupOf(item, kind = kindOf(item)) {
  return GROUP_TITLES[kind] ?? 'More';
}

/** Headings in the order they are drawn: the likeliest domain first, else by best result. */
export function groupOrder(ranked, domainWeights = null) {
  const seen = new Map();
  ranked.forEach(({ item, kind, step }, index) => {
    const group = groupOf(item, kind);
    const weight = step === STEP.PLUMBING ? -1 : (domainWeights?.[domainOf(kind, item)] ?? 0);
    const known = seen.get(group);
    if (!known) seen.set(group, { index, weight });
    else if (weight > known.weight) known.weight = weight;
  });
  return [...seen.entries()]
    .sort(([, a], [, b]) => (b.weight - a.weight) || (a.index - b.index))
    .map(([group]) => group);
}

const count = (n, one, many) => (n > 0 ? `${n.toLocaleString('en-US')} ${n === 1 ? one : many}` : null);
const line = (...parts) => parts.filter(Boolean).join(' · ');

/** What a top row says it is: "Movie collection · 147 films". */
export function describe(item, kind = kindOf(item)) {
  const meta = item.metadata ?? {};
  const size = sizeOf(item);
  const section = meta.librarySectionType;
  const year = meta.year ? String(meta.year) : null;
  switch (kind) {
    case 'collection':
    case 'genre': {
      const [word, one, many] = section === 'movie' ? ['Movie ', 'film', 'films']
        : section === 'show' ? ['Show ', 'show', 'shows']
          : section === 'artist' ? ['Music ', kind === 'genre' ? 'album' : 'item', kind === 'genre' ? 'albums' : 'items']
            : ['', 'item', 'items'];
      const text = `${word}${kind}`;
      return line(text[0].toUpperCase() + text.slice(1), count(size, one, many));
    }
    case 'movie': return line('Film', year);
    case 'show': return line('Show', count(size, 'episode', 'episodes'));
    case 'season': return line('Season', count(size, 'episode', 'episodes'));
    case 'episode': return line('Episode', meta.grandparentTitle);
    case 'artist': return 'Artist';
    case 'author': return 'Author';
    case 'album': return line('Album', year);
    case 'track': return line('Song', meta.artist);
    case 'book': return line('Book', meta.author);
    case 'ebook': return line('Ebook', meta.author);
    case 'periodical': return line('Series', count(size, 'issue', 'issues'));
    case 'issue': return line('Issue', meta.parentTitle);
    case 'document': return 'Document';
    case 'playlist': return line('Playlist', count(size, 'item', 'items'));
    case 'textcollection': return line('Poem collection', count(size, 'poem', 'poems'));
    case 'hymn': return 'Hymn';
    case 'poem': return line('Poem', meta.author);
    case 'talk': return line('Talk', meta.speaker);
    case 'scripture': return 'Scripture';
    case 'program': return line('Program', count(size, 'item', 'items'));
    case 'watchlist': return line('Watchlist', count(size, 'item', 'items'));
    case 'query': return 'Saved query';
    case 'menu': return line('Menu', count(size, 'item', 'items'));
    case 'photo': return 'Photos';
    case 'game': return 'Game';
    case 'file': return 'File';
    default: return '';
  }
}
