/**
 * The words table ("terms"): one row per media kind, sent with every item and
 * container so every client says the same words (spec section 2).
 *
 * A row's words can be overridden one at a time: by a flat-file manifest's
 * `terms:` (a songbook whose unit is "Primary song"), and the default row by
 * `play_on_demand.default_terms`. The ordinal ("Lesson 2 of 31", "Track 3 of 12")
 * is rendered here from the item's own index and its container's count.
 *
 * @module content-catalog/domain/media/mediaTerms
 */
import { isInOrderKind, normalizeKind } from './mediaKinds.mjs';

/** Word keys a `terms:` override may set. `roles` is a map of role → label. */
export const TERM_KEYS = Object.freeze(['collection', 'collections', 'unit', 'units', 'parent', 'grandparent', 'next', 'roles']);
const TERM_KEY_SET = new Set(TERM_KEYS);

/**
 * How a kind's ordinal is written:
 * - unitOf:  "Lesson 2 of 31" / "Lesson 2"
 * - unitOnly: "Chapter 4", "Hymn 12" (a number that stands alone)
 * - season:  "S1 E3" / "E3"
 * - bareOf:  "3 of 20"
 * - yearRuntime: "1999 · 2h 16m"
 * - date:    "Jul 4, 2024"
 * - none:    never one (a console's games are in no order)
 * `group` names the outer number ("Disc 2 · Track 3", "Part 2 · Chapter 4").
 */
const ROWS = Object.freeze({
  show:       { collection: 'show', collections: 'shows', unit: 'episode', units: 'episodes', parent: 'season', grandparent: 'show', next: 'Next episode', style: 'season', roles: {} },
  course:     { collection: 'course', collections: 'courses', unit: 'lesson', units: 'lessons', parent: 'course', grandparent: 'collection', next: 'Next lesson', style: 'unitOf', roles: { maker: 'Presenter', owner: 'Provider' } },
  film:       { collection: 'film', collections: 'films', unit: 'film', units: 'films', parent: 'collection', grandparent: null, next: null, style: 'yearRuntime', roles: { maker: 'Director' } },
  clip:       { collection: 'album', collections: 'albums', unit: 'clip', units: 'clips', parent: 'event', grandparent: 'year', next: 'Next clip', style: 'date', roles: {} },
  collection: { collection: 'collection', collections: 'collections', unit: 'video', units: 'videos', parent: 'collection', grandparent: 'library', next: 'Next', style: 'bareOf', roles: {} },
  sessions:   { collection: 'collection', collections: 'collections', unit: 'session', units: 'sessions', parent: 'season', grandparent: 'show', next: 'Next session', style: 'unitOf', roles: { maker: 'Instructor' } },
  music:      { collection: 'album', collections: 'albums', unit: 'track', units: 'tracks', parent: 'album', grandparent: 'album artist', next: 'Next track', style: 'unitOf', group: 'Disc', roles: { maker: 'Artist', owner: 'Album artist' } },
  book:       { collection: 'book', collections: 'books', unit: 'chapter', units: 'chapters', parent: 'book', grandparent: 'series', next: 'Next chapter', style: 'unitOf', group: 'Part', roles: { maker: 'Author', narrator: 'Narrator' } },
  talks:      { collection: 'series', collections: 'series', unit: 'talk', units: 'talks', parent: 'series', grandparent: 'speaker', next: 'Next talk', style: 'unitOf', roles: { maker: 'Speaker', owner: 'Publisher' } },
  poems:      { collection: 'poem collection', collections: 'poem collections', unit: 'poem', units: 'poems', parent: 'poem collection', grandparent: 'anthology', next: 'Next poem', style: 'unitOf', roles: { maker: 'Poet', owner: 'Editor' } },
  scripture:  { collection: 'book', collections: 'books', unit: 'chapter', units: 'chapters', parent: 'book', grandparent: 'volume', next: 'Next chapter', style: 'unitOnly', roles: {} },
  hymns:      { collection: 'hymnbook', collections: 'hymnbooks', unit: 'hymn', units: 'hymns', parent: 'hymnbook', grandparent: null, next: 'Next hymn', style: 'unitOnly', roles: { maker: 'Composer', owner: 'Author' } },
  songs:      { collection: 'songbook', collections: 'songbooks', unit: 'song', units: 'songs', parent: 'songbook', grandparent: null, next: 'Next song', style: 'unitOf', roles: { maker: 'Composer', owner: 'Author' } },
  game:       { collection: 'console', collections: 'consoles', unit: 'game', units: 'games', parent: 'console', grandparent: null, next: null, style: 'none', roles: {} },
  // The one default row (play_on_demand.default_terms overrides its words).
  unknown:    { collection: 'collection', collections: 'collections', unit: 'track', units: 'tracks', parent: 'collection', grandparent: null, next: 'Next track', style: 'unitOf', roles: {} },
});

/** The shipped words of a kind's row (a copy). Unknown kinds get the default row. */
export function termsRow(kind) {
  const row = ROWS[normalizeKind(kind) ?? 'unknown'] ?? ROWS.unknown;
  return { ...row, roles: { ...row.roles } };
}

/**
 * A `terms:` override checked against the word keys.
 * @param {*} value
 * @returns {{terms: Object, invalid: string[]}} the usable words, and every key (or
 *   `roles.<x>`) that is not a word or not a string
 */
export function validateTermsOverride(value) {
  const terms = {};
  const invalid = [];
  if (value == null) return { terms, invalid };
  if (typeof value !== 'object' || Array.isArray(value)) return { terms, invalid: ['terms'] };
  for (const [key, word] of Object.entries(value)) {
    if (!TERM_KEY_SET.has(key)) { invalid.push(key); continue; }
    if (key === 'roles') {
      if (!word || typeof word !== 'object' || Array.isArray(word)) { invalid.push('roles'); continue; }
      const roles = {};
      for (const [role, label] of Object.entries(word)) {
        if (typeof label === 'string' && label.trim()) roles[role] = label.trim();
        else invalid.push(`roles.${role}`);
      }
      terms.roles = roles;
      continue;
    }
    if (typeof word === 'string' && word.trim()) terms[key] = word.trim();
    else invalid.push(key);
  }
  return { terms, invalid };
}

function withOverrides(row, override) {
  if (!override) return row;
  const { terms } = validateTermsOverride(override);
  const { roles, ...words } = terms;
  return { ...row, ...words, roles: { ...row.roles, ...(roles || {}) } };
}

const positive = (v) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isInteger(n) && n > 0 ? n : null;
};
const nonNegative = (v) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isInteger(n) && n >= 0 ? n : null;
};
const capitalize = (word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function runtime(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return null;
  const minutes = Math.round(s / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

function dateLabel(value) {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  if (!match) return null;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : null;
}

/**
 * The ordinal of an item in a kind's row, or null when nothing to say.
 * @param {Object} row - termsRow (with overrides)
 * @param {{index?: number, count?: number, parentIndex?: number, groupCount?: number,
 *   year?: number, duration?: number, date?: string}} position
 * @returns {string|null}
 */
export function renderOrdinal(row, position = {}) {
  const index = nonNegative(position.index);
  const count = positive(position.count);
  const unit = capitalize(row.unit);
  switch (row.style) {
    case 'season': {
      if (index == null) return null;
      const season = nonNegative(position.parentIndex);
      return season != null ? `S${season} E${index}` : `E${index}`;
    }
    case 'unitOnly':
      return index == null ? null : `${unit} ${index}`;
    case 'bareOf':
      if (index == null) return null;
      return count && count >= index ? `${index} of ${count}` : String(index);
    case 'yearRuntime': {
      const parts = [positive(position.year), runtime(position.duration)].filter(Boolean);
      return parts.length ? parts.join(' · ') : null;
    }
    case 'none':
      return null;
    case 'date':
      return dateLabel(position.date);
    default: {
      if (index == null) return null;
      const group = positive(position.parentIndex);
      const groups = positive(position.groupCount);
      // A disc or part is named only when there is more than one (or it is past the first).
      if (row.group && group && (group > 1 || (groups && groups > 1))) {
        return `${row.group} ${group} · ${unit} ${index}`;
      }
      return count && count >= index ? `${unit} ${index} of ${count}` : `${unit} ${index}`;
    }
  }
}

/** The kinds whose show has a word of its own: the row's grandparent. */
const SHOW_IS_GRANDPARENT = new Set(['course', 'sessions']);

/**
 * A row's words for a container at a level its source states: a season is its
 * kind's parent ("season", "course"), a show of courses or of sessions its
 * grandparent ("collection", "show"), a playlist a playlist, an artist its kind's maker, holding that kind's
 * collections, a source's collection a collection of the kind's units. Any other
 * level keeps the row.
 */
function atLevel(row, kind, level) {
  const named = (collection, more = {}) => ({
    ...row, collection, collections: collection === row.collection ? row.collections : `${collection}s`, ...more,
  });
  switch (level) {
    case 'season': return row.parent ? named(row.parent) : row;
    case 'show': return SHOW_IS_GRANDPARENT.has(kind) && row.grandparent ? named(row.grandparent) : row;
    case 'playlist': return named('playlist');
    case 'collection': return named('collection');
    case 'artist': return named((row.roles.maker ?? 'artist').toLowerCase(), { unit: row.collection, units: row.collections });
    default: return row;
  }
}

/**
 * The terms sent with an item or container.
 * @param {string} kind - a resolved kind (resolveKind)
 * @param {{override?: Object, defaultTerms?: Object, position?: Object, level?: string|null}} [opts]
 *   override: a source's `terms:`; defaultTerms: play_on_demand.default_terms (the
 *   unknown row only); position: what renderOrdinal reads; level: a container's own
 *   type (season, show, playlist, collection, artist); any other, or null for a leaf,
 *   keeps the kind's row
 * @returns {{kind: string, collection: string, collections: string, unit: string,
 *   units: string, parent: string|null, grandparent: string|null, ordinal: string|null,
 *   next: string|null, inOrder: boolean, roles: Object}}
 */
export function termsFor(kind, { override = null, defaultTerms = null, position = {}, level = null } = {}) {
  const resolved = normalizeKind(kind) ?? 'unknown';
  let row = termsRow(resolved);
  if (resolved === 'unknown') row = withOverrides(row, defaultTerms);
  row = atLevel(row, resolved, level);
  row = withOverrides(row, override);
  return {
    kind: resolved,
    collection: row.collection,
    collections: row.collections,
    unit: row.unit,
    units: row.units,
    parent: row.parent ?? null,
    grandparent: row.grandparent ?? null,
    ordinal: renderOrdinal(row, position),
    next: row.next ?? null,
    inOrder: isInOrderKind(resolved),
    roles: row.roles,
  };
}

export default { TERM_KEYS, termsRow, validateTermsOverride, renderOrdinal, termsFor };
