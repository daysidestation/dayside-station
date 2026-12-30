// The kind of an item in one word, and what it counts.
//
// The server says what an item is (`terms`, the media kinds spec): a playable item is
// its unit ("Lesson"), a container its collection ("Course", "Poem collection"), a movie
// a Film. An item without words (a search row, an older answer, a kind the server could
// not name) is labelled by its type and its library: an audiobook library's track is an
// Audiobook, its album a Book and its artist an Author; a music track is a Song.
// The one place a kind gets its word: every page, row and list reads it here. A kind that
// is not known has no word, and nothing is printed for it.

const FIXED = Object.freeze({
  movie: 'Film', episode: 'Episode', show: 'TV Show', series: 'TV Show', season: 'Season', video: 'Video', clip: 'Clip',
  track: 'Song', album: 'Album', artist: 'Artist', audio: 'Audio',
  book: 'Book', audiobook: 'Audiobook', chapter: 'Chapter', author: 'Author',
  issue: 'Issue', ebook: 'Ebook', document: 'Document',
  collection: 'Collection', playlist: 'Playlist', watchlist: 'Watchlist', program: 'Program', menu: 'Menu', query: 'Collection',
  library: 'Library', genre: 'Genre', decade: 'Decade', channel: 'Channel', course: 'Course', folder: 'Folder',
  poem: 'Poem', talk: 'Talk', hymn: 'Hymn', scripture: 'Scripture', conference: 'Conference',
  photo: 'Photo', image: 'Image', person: 'Person', game: 'Game', console: 'Console',
});

/** Containers whatever `itemType` says (Plex playlists are listed as leaves). */
const CONTAINER_TYPES = new Set(['show', 'season', 'artist', 'album', 'playlist', 'collection', 'series']);
/** A still picture is not a clip, though its library's kind is. */
const PICTURE_TYPES = new Set(['image', 'photo']);
/** The kinds whose top level lists playable items (a hymnbook its hymns). */
const FLAT_KINDS = new Set(['hymns', 'songs']);

function typeOf(item) {
  const t = item?.type ?? item?.metadata?.type ?? item?.mediaType;
  return t ? String(t).toLowerCase() : null;
}

const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const plural = (word) => (word.endsWith('s') ? word : `${word}s`);
/** What a library is named for: its kind's word in the plural ("Movies", "Tracks"). */
const NAMED = new Map([...Object.values(FIXED).map((word) => [plural(word).toLowerCase(), word]), ['movies', 'Film'], ['movie', 'Film'], ['tracks', 'Song']]);
const isWord = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * The server's words for an item (`terms`), or null when it has none to use: none sent, a
 * kind it could not name, a library's own page (its collection is its kind's word, never
 * the library's), or a text library row that does not say which level it is.
 */
export function wordsOf(item) {
  // A search row has no `terms` yet; something to read brings its own words.
  const terms = item?.terms ?? (item?.mediaType === 'document' ? item.metadata?.mediaTerms : undefined);
  if (terms === null || typeof terms !== 'object' || Array.isArray(terms)) return null;
  // Something to read is of no media kind the server knows, yet its words are right ("series", "issue").
  if (terms.kind === 'unknown' && item.mediaType !== 'document') return null;
  // An ebook gets the server's stock words ("track"); its type says it.
  if (typeOf(item) === 'ebook') return null;
  if ((item.sourceType ?? item.metadata?.sourceType) === 'librarySection') return null;
  if (!typeOf(item) && String(item.id ?? '').startsWith('text:')) return null;
  return terms;
}

/** Whether an item holds others: by its type, else by what the answer says of it. */
function isHolder(item) {
  const type = typeOf(item);
  if (CONTAINER_TYPES.has(type)) return true;
  if (item?.itemType) return item.itemType === 'container';
  // An info answer names no itemType; only a container's has a count of its items.
  return type === 'book' || typeof item?.itemCount === 'number';
}

/** A page above its kind's own collections (all poem collections, a volume of books). */
function isUpperLevel(item, terms) {
  return typeOf(item) === 'collection' && terms.collection !== 'collection' && !FLAT_KINDS.has(terms.kind);
}

/** The word for a container, from its words; null where they do not name it (a person, a filter). */
function collectionWord(item, terms) {
  const type = typeOf(item);
  if (isUpperLevel(item, terms)) return 'collection';
  if (type && type !== 'book' && !CONTAINER_TYPES.has(type)) return null;
  // Words that name a season's show leave the season to `parent` ("season", "course").
  if (type === 'season' && terms.collection === 'show') return terms.parent || 'season';
  return terms.collection;
}

/** True when the item comes from an audiobook (or book) library. */
export function isBookLibrary(item) {
  const section = item?.metadata?.librarySectionTitle ?? item?.librarySectionTitle ?? '';
  return /audiobook|\bbooks?\b/i.test(String(section));
}

/** True for a book, its author and its chapters: by the server's kind, else by the library's name. */
export function isBook(item) {
  const terms = wordsOf(item);
  return terms ? terms.kind === 'book' : isBookLibrary(item);
}

/** The server's word, but for the two things that have another name where it sends none: "TV Show" and "Song". */
function spoken(word, { kind }) {
  if (kind === 'show' && word === 'show') return FIXED.show;
  if (kind === 'music' && word === 'track') return FIXED.track;
  return capitalize(word);
}

/** An item's kind in one word ("Album"), or null for one that is not known. */
export function kindLabel(item) {
  const type = typeOf(item);
  const terms = type === 'library' ? null : wordsOf(item);
  if (terms) {
    if (type === 'movie') return 'Film';
    const word = isHolder(item) ? collectionWord(item, terms) : PICTURE_TYPES.has(type) ? null : terms.unit;
    if (isWord(word)) return spoken(word.trim(), terms);
  }
  if (!type) return null;
  const book = isBookLibrary(item);
  if (book && type === 'track') return 'Audiobook';
  if (book && type === 'album') return 'Book';
  if (book && type === 'artist') return 'Author';
  // Something to read is a series of issues, never of episodes.
  if (type === 'series' && item?.mediaType === 'document') return 'Series';
  return Object.hasOwn(FIXED, type) ? FIXED[type] : null;
}

/** What a row says an item is: an episode by its place ("S2 E4") where that is known, else its kind. */
export function kindWord(item) {
  const label = kindLabel(item);
  if (label !== FIXED.episode) return label;
  const { ordinal } = wordsOf(item) ?? {};
  if (/^S\d+ E\d+$/.test(ordinal ?? '')) return ordinal;
  const [season, episode] = [item.parentIndex ?? item.metadata?.parentIndex, item.itemIndex ?? item.metadata?.itemIndex];
  return Number.isInteger(season) && Number.isInteger(episode) ? `S${season} E${episode}` : label;
}

/** A kind's word for counting, `[one, many]`: "song", "songs". Null for a kind that is not known. */
export function kindNouns(item) {
  const label = kindLabel(item);
  if (!label) return null;
  const one = label.startsWith('TV ') ? `TV ${label.slice(3).toLowerCase()}` : label.toLowerCase();
  return [one, plural(one)];
}

/** What an item that nothing names is called: "Untitled film", or "Untitled". */
export function untitled(item) {
  return ['Untitled', kindNouns(item)?.[0]].filter(Boolean).join(' ');
}

/** The kind a library is named for ("Movies" is "Film"), or null for a name of its own ("News"). */
export function kindNamed(name) {
  return NAMED.get(String(name).trim().toLowerCase()) ?? null;
}

/**
 * What a container's own count counts, `[one, many]`: a show's lessons, an author's books.
 * Null without words, and where the units are not what it lists (a source's collection, a
 * page above its kind's collections).
 */
export function unitWords(item) {
  const terms = wordsOf(item);
  // A library of things to read lists its series.
  if (terms && typeOf(item) === 'library') return isWord(terms.collection) ? [terms.collection, terms.collections || `${terms.collection}s`] : null;
  if (!terms || !isWord(terms.unit) || typeOf(item) === 'collection' && !FLAT_KINDS.has(terms.kind)) return null;
  return [terms.unit, isWord(terms.units) ? terms.units : `${terms.unit}s`];
}

/** Whether Shuffle is offered: not for a work the server is sure plays in its own order. */
export function offersShuffle(item) {
  const terms = item?.terms;
  return !(terms && terms.inOrder === true && terms.unsure !== true);
}

export default kindLabel;
