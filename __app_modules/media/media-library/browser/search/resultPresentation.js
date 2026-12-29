// frontend/src/modules/Media/search/resultPresentation.js
// Human-facing title/subtitle derivation for search result rows. Raw source
// ids and mediaType slugs never render — everything routes through friendly
// labels ("Music · Album · 47 min", "TV Show · 155 episodes", "Audiobook").
import { looksLikeMachineTitle } from "../../../../../frontend/src/hooks/useStreamingSearch.js";
import { sourceLabel } from "../../../../../__capabilities/content-catalog/browser/source-labels.mjs";
import { parseDateTitle, presentTitle } from "../browse/tilePresentation.js";
import { isBook, kindLabel, unitWords, wordsOf } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";

const TYPE_LABELS = {
  movie: 'Movie',
  show: 'TV Show',
  series: 'TV Show',
  season: 'Season',
  episode: 'Episode',
  album: 'Album',
  artist: 'Artist',
  track: 'Track',
  audiobook: 'Audiobook',
  book: 'Book',
  photo: 'Photo',
  video: 'Video',
  watchlist: 'Watchlist',
  program: 'Program',
  menu: 'Menu',
  audio: 'Audio',
  game: 'Game',
  playlist: 'Playlist',
  collection: 'Collection',
};

const PLURAL_TYPE_LABELS = new Map(
  [...new Set(Object.values(TYPE_LABELS))].map(label => [`${label.toLowerCase()}s`, label]),
);

const CHILD_NOUNS = {
  show: 'episode',
  series: 'episode',
  season: 'episode',
  album: 'track',
  artist: 'album',
  audiobook: 'chapter',
  playlist: 'item',
  collection: 'item',
  watchlist: 'item',
  program: 'item',
  menu: 'item',
};

// Normalize only plural labels we already use for media types; custom library
// names such as "News" and "Series" must remain exactly as Plex supplied them.
function singularize(label) {
  const raw = String(label);
  return PLURAL_TYPE_LABELS.get(raw.trim().toLowerCase()) || raw;
}

function capitalize(word) {
  const w = String(word);
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function rawType(row) {
  const t = row?.type ?? row?.metadata?.type ?? row?.mediaType;
  return t ? String(t).toLowerCase() : null;
}

/** "47 min", "5 hr 12 min" — duration is in seconds. */
export function formatDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 1) return '1 min';
  if (totalMin < 60) return `${totalMin} min`;
  const hr = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return min > 0 ? `${hr} hr ${min} min` : `${hr} hr`;
}

/**
 * Display title for a result row. Machine filenames (timestamps, extension
 * blobs) get de-uglified when metadata offers nothing better.
 */
export function displayTitle(row) {
  const raw = row?.title ?? String(row?.id ?? row?.itemId ?? '');
  // A date-named file reads "<source> · Oct 5", never the bare date.
  if (parseDateTitle(raw)) {
    // Nothing above it names it: fall back to where it came from, never a bare "Oct 5".
    const parentTitle = row?.parentTitle ?? row?.parent ?? row?.metadata?.parentTitle;
    const grandparentTitle = row?.grandparentTitle ?? row?.metadata?.grandparentTitle;
    const named = parentTitle || grandparentTitle;
    const origin = named ? null : sourceLabel(row?.source ?? String(row?.id ?? '').split(':')[0]);
    return presentTitle({
      ...row,
      title: raw,
      parentTitle: parentTitle || origin,
      grandparentTitle,
    });
  }
  if (!looksLikeMachineTitle(raw)) return raw;
  const cleaned = String(raw)
    .replace(/\.[a-z0-9]{2,4}$/i, '') // strip extension
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw;
}

/**
 * What a library's name says of a kind word: `same` when it is that word or its plural
 * ("Lessons" over a Lesson), `includes` when it only ends in one ("TV Shows" over a
 * Show), else null.
 */
function sectionSays(section, label, plural) {
  const name = section.trim().toLowerCase();
  const words = [label, plural].filter(Boolean).map((word) => word.toLowerCase());
  if (words.includes(name)) return 'same';
  return words.some((word) => name.endsWith(` ${word}`)) ? 'includes' : null;
}

/**
 * "Artist — Album" of a music track: what tells two same-titled results apart.
 * Producers: metadata.artist/album/parentTitle/grandparentTitle (the Plex search
 * mapper, PlexAdapter._hubResultToTrackItem) and the top-level parentTitle /
 * grandparentTitle copy of the list API (api/list.mjs).
 */
export function trackContext(row) {
  const artist = row?.metadata?.artist ?? row?.metadata?.grandparentTitle ?? row?.grandparentTitle;
  const album = row?.metadata?.album ?? row?.metadata?.parentTitle ?? row?.parentTitle;
  return [artist, album].filter(Boolean).join(' \u2014 ');
}

/**
 * The line a result row shows. A status ("On <screen>", a start in flight) used
 * to replace the whole line, so a track lost the album that told it from its
 * namesakes while it was being cast. A track keeps its artist and album and
 * the status follows; any other row keeps the status alone.
 */
export function rowSubtitle(row, status, base = resultSubtitle(row)) {
  if (!status) return base;
  const context = rawType(row) === 'track' ? trackContext(row) : '';
  return context ? `${context} \u00b7 ${status}` : status;
}

/**
 * Context line under the title: library section + human type + count/length.
 * e.g. "Music · Album · 47 min", "TV Show · 155 episodes", "Audiobook".
 * Never a raw source id, never a mediaType slug. `context: false` leaves out a
 * track's artist and album, for a page that says them itself.
 */
export function resultSubtitle(row, { context: withContext = true } = {}) {
  const parts = [];
  const type = rawType(row);
  let section = row?.metadata?.librarySectionTitle
    ? singularize(row.metadata.librarySectionTitle)
    : null;
  // A film library's name says no more than the kind: "Film", once.
  if (section && type === 'movie' && /^(movie|film)$/i.test(section)) section = null;
  // By library kind (2026-11-27): an audiobook is "Audiobook", a song "Song".
  const words = wordsOf(row);
  let typeLabel = kindLabel(row) ?? (type ? (TYPE_LABELS[type] ?? capitalize(type)) : null);

  const says = section && words && typeLabel
    ? sectionSays(section, typeLabel, typeLabel.toLowerCase() === words.unit ? words.units : words.collections) : null;
  // The library is named for the kind: the kind's own word, once.
  if (says === 'same') section = null;

  if (section) {
    parts.push(section);
    // Drop the type when the section already says it ("Audiobooks" + album,
    // "TV Shows" + show) — no "Audiobook · Album" noise.
    const redundant = typeLabel && (
      typeLabel.toLowerCase() === section.toLowerCase()
      || says === 'includes'
      || (section.toLowerCase() === 'audiobook' && isBook(row) && ['album', 'book', 'track'].includes(type))
    );
    if (redundant) typeLabel = null;
  }
  if (typeLabel) parts.push(typeLabel);

  // For a music track, the artist/album is what actually distinguishes two
  // rows with the same title ("Hey Jude" the single vs the album cut). Show
  // it right after the type so identical titles are never ambiguous.
  if (type === 'track' && withContext) {
    const context = trackContext(row);
    if (context) {
      // The library's name is the first thing a one-line row cuts off at phone
      // width, and it never tells two tracks apart; the context does. Spend
      // the width on it.
      if (section && typeLabel) parts.splice(parts.indexOf(section), 1);
      parts.push(context);
    }
  }

  // An issue is told from its namesakes ("December 1985") by its series, a book by who wrote it.
  const whose = type === 'issue' ? row?.metadata?.parentTitle ?? row?.parentTitle : type === 'ebook' ? row?.metadata?.author : null;
  if (whose && withContext) parts.push(whose);

  const childCount = row?.childCount ?? row?.metadata?.childCount;
  const [noun, nouns] = unitWords(row) ?? [CHILD_NOUNS[type], `${CHILD_NOUNS[type]}s`];
  if (typeof childCount === 'number' && childCount > 0 && noun) {
    parts.push(`${childCount} ${childCount === 1 ? noun : nouns}`);
  } else {
    // Something to read counts pages there, not seconds.
    const duration = row?.mediaType === 'document' ? null : formatDuration(row?.duration);
    if (duration) parts.push(duration);
  }

  // Last resort: a friendly source name beats an empty line — but never the raw id.
  if (parts.length === 0) {
    const label = sourceLabel(row?.source ?? String(row?.id ?? '').split(':')[0]);
    if (label) parts.push(label);
  }
  return parts.join(' · ');
}

/**
 * A source's root row ("plex:" titled "plex") has the id for a title and the
 * human name ("Movies & TV") as its subtitle. Lead with the human name.
 */
export function sourceRootPresentation(row) {
  const id = String(row?.id ?? row?.itemId ?? '');
  const m = /^([\w-]+):$/.exec(id);
  const title = displayTitle(row);
  if (!m || String(row?.title ?? m[1]).toLowerCase() !== m[1].toLowerCase()) return { title, subtitle: resultSubtitle(row) };
  const human = resultSubtitle(row);
  return human ? { title: human, subtitle: null } : { title, subtitle: null };
}
