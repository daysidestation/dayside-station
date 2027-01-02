// What is done with an item, and how far into it one is, by its kind: a film is played and has minutes left, a book is
// listened to in parts, a magazine is read by the page, photos are looked at. One table; no surface has words of its own.
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';
import { isBookLibrary, wordsOf } from '../../../../../__capabilities/content-catalog/browser/kind-labels.mjs';
import { destinationLabels } from '../habits/playDestination.js';
import { formatLeft, spotsSummary, whereLine } from '../household/householdModel.js';
import { readingOf } from '../lib/reading.js';
import { isShowItem } from '../search/showOn.js';

// `to`: the verb before a title. `onScreen`: the verb when it goes to a screen.
const words = (verb, resumeVerb, to, unit, onScreen = verb) => Object.freeze({ verb, resumeVerb, to, unit, onScreen });
const PLAY = words('Play', 'Resume', 'Play', 'time');
const LISTEN = words('Listen', 'Continue', 'Listen to', 'time');

/** The server's media kinds, and the kinds that are not media: what is read, photos and games. */
export const ITEM_VERBS = Object.freeze({
  show: PLAY, course: PLAY, film: PLAY, clip: PLAY, collection: PLAY, sessions: PLAY, talks: PLAY,
  music: PLAY, hymns: PLAY, songs: PLAY,
  book: LISTEN, poems: LISTEN, scripture: LISTEN,
  reading: words('Read', 'Continue reading', 'Read', 'pages'),
  photos: words('View', 'View', 'View', 'count', 'Show'),
  // A game keeps its own saves: there is no place to say.
  game: words('Play', 'Play', 'Play', null),
  podcast: LISTEN,
  // It goes on whether anyone listens or not.
  radio: words('Listen', 'Listen', 'Listen to', null),
  // A kind nobody has named yet is played, as everything was; its place could be minutes or pages, so none is said.
  unknown: words('Play', 'Resume', 'Play', null),
});

const OF_TYPE = Object.freeze({
  movie: 'film', film: 'film', show: 'show', season: 'show', episode: 'show', series: 'show',
  clip: 'clip', video: 'clip', course: 'course', track: 'music', album: 'music', artist: 'music', song: 'music',
  book: 'book', audiobook: 'book', author: 'book', chapter: 'book',
  poem: 'poems', talk: 'talks', conference: 'talks', hymn: 'hymns', scripture: 'scripture',
  game: 'game', console: 'game', podcast: 'podcast', radio: 'radio',
});
// A source that holds one kind of thing, for a row that came without its type.
const OF_SOURCE = Object.freeze({
  retroarch: 'game', scripture: 'scripture', talk: 'talks', hymn: 'hymns', primary: 'songs',
  poem: 'poems', poetry: 'poems', podcast: 'podcast', audiobook: 'book', youtube: 'clip',
});
const OF_MEDIA = Object.freeze({ video: 'clip', audio: 'music' });
const PHOTO_SOURCES = new Set(['immich', 'familyphotos']);
const ALIASES = Object.freeze({ books: 'book', movie: 'film', games: 'game' });
const known = (kind) => {
  const name = ALIASES[kind] ?? kind;
  return typeof name === 'string' && name !== 'unknown' && Object.hasOwn(ITEM_VERBS, name) ? name : null;
};

const typeOf = (item) => String(item?.type ?? item?.metadata?.type ?? '').toLowerCase();

/** The row of the table an item is in. What it is goes before the library it is filed in. */
export function verbKindOf(item) {
  if (!item) return 'unknown';
  const type = typeOf(item);
  if (OF_TYPE[type] === 'game') return 'game';
  const source = String(item.source ?? String(item.id ?? item.contentId ?? '').split(':')[0]).toLowerCase();
  if (readingOf(item)) return 'reading';
  if (type === 'podcast' || type === 'radio') return type;
  if (isShowItem(item) || (PHOTO_SOURCES.has(source) && isContainer(item))) return 'photos';
  return known(wordsOf(item)?.kind) ?? known(item.libraryKind) ?? known(item.metadata?.mediaKind) ?? known(item.metadata?.libraryKind)
    ?? (isBookLibrary(item) ? 'book' : null) ?? OF_TYPE[type]
    ?? OF_SOURCE[source] ?? OF_MEDIA[item.mediaType] ?? 'unknown';
}

export const verbsOf = (item) => ITEM_VERBS[verbKindOf(item)];

/**
 * The words on a play control: `short` for a row's button, `sentence` with where it goes ("Listen on Den TV").
 * @param {object} item
 * @param {object} destination `destinationFor(item)`
 * @param {{ title?: string|null, resume?: boolean }} [options] `title`: named, for a screen reader ("Listen to Dune here")
 */
export function itemLabels(item, destination, { title = null, resume = false } = {}) {
  const away = destination?.source === 'ask' || destination?.targetIds?.length > 0;
  const at = resume ? { verb: verbsOf(item).resumeVerb, to: verbsOf(item).resumeVerb } : wordsAt(item, away);
  return destinationLabels(destination, { verb: title ? `${at.to} ${title}` : at.verb });
}

/** What a ▶'s tooltip says: only what a press does. The row beside it already names the item. */
export function playHint(item, destination) {
  if (destination?.source === 'ask') return `Choose where to ${wordsAt(item, true).to.toLowerCase()}`;
  return itemLabels(item, destination).sentence;
}

/** Played once more: "Listen again", and named "Listen to Dune again". Several kinds together are played. */
export function againLabels(items, title) {
  const [first, ...rest] = items.map(verbsOf);
  const { verb, to } = rest.every((words) => words === first) ? first : PLAY;
  return { short: `${verb} again`, sentence: `${to} ${title} again` };
}

/** The verb here, or sent to a device: photos are viewed here and shown there. */
function wordsAt(item, away) {
  const { verb, to, onScreen } = verbsOf(item);
  return away && onScreen !== verb ? { verb: onScreen, to: onScreen } : { verb, to };
}

/** The verb for a list of devices to send it to: "Listen on…". */
export const sendVerbOf = (item) => verbsOf(item).onScreen;

/** Over a list of devices: "Listen to Dune on". */
export const whereHeading = (item, title = null) => (title ? `${wordsAt(item, true).to} ${title} on` : `${sendVerbOf(item)} on`);

/** Its place in pages: an issue's own count, or how far through a book whose pages are not counted. */
function pagesLine({ playhead, duration, percent }) {
  if (duration > 0 && playhead > 0) return `Page ${playhead} of ${duration}`;
  return percent >= 1 ? `${Math.round(percent)} % read` : null;
}

/**
 * The one line that says how far one is: "44 min left", "Part 3 of 8 · 6 h 3 min left", "Page 41 of 212".
 * @param {object} item
 * @param {object|null} place its household entry
 * @param {{ nameFor?: (id: string) => string|null, settled?: boolean }} [options] `nameFor`: say the device too.
 *   `settled: false`: the household's lists are still read.
 * @returns {string|null|undefined} null: nothing to say. undefined: a book's part is not known yet, so the line waits
 *   instead of saying less first.
 */
export function progressLine(item, place, { nameFor = null, settled = true } = {}) {
  if (!place || place.finished) return null;
  const kind = verbKindOf(item);
  const { unit } = ITEM_VERBS[kind];
  if (unit === 'pages') return pagesLine(place);
  if (unit !== 'time') return null;
  if (kind === 'book' && !settled && !place.partCount) return undefined;
  const places = nameFor ? spotsSummary(place, nameFor) : null;
  if (places) return places;
  const part = place.partIndex > 0 && place.partCount > 1 ? `Part ${place.partIndex} of ${place.partCount}` : null;
  const left = Number.isFinite(place.remainingSec) ? formatLeft(0, place.remainingSec) : formatLeft(place.playhead, place.duration);
  const line = [part, left].filter(Boolean);
  if (line.length && nameFor) line.push(whereLine(place, nameFor));
  return line.filter(Boolean).join(' · ') || null;
}
