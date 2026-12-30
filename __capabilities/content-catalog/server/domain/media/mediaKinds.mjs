/**
 * Media kinds: what an item or a container is, decided once on the server
 * (spec 2026-12-11 "Media kinds, terms and relations", section 1).
 *
 * Each source defines itself. A kind is never read from an id's shape, a
 * library's title pattern or a season's name. It comes, most specific first, from:
 *
 *   1. a Plex label `kind:<kind>` on the item (or an ancestor whose labels the
 *      adapter merged in): `metadata.labels`
 *   2. a kind the source declares in its own config (a flat-file collection's
 *      manifest, an adapter's constant): `metadata.mediaKind`; the older
 *      `metadata.libraryKind` (`books`, `talks`, `music`) is read the same way
 *   3. the household's `play_on_demand.library_kinds`, keyed by library title or
 *      Plex section id (exact keys, never a pattern)
 *   4. the source's default for its own types, which the adapter states:
 *      `metadata.defaultKind` (Plex: show → show, movie → film, artist → music)
 *   5. `unknown`, which takes the one default terms row
 *
 * @module content-catalog/domain/media/mediaKinds
 */

/** The fixed list. */
export const MEDIA_KINDS = Object.freeze([
  'show', 'course', 'film', 'clip', 'collection', 'sessions', 'music',
  'book', 'talks', 'poems', 'scripture', 'hymns', 'songs', 'game', 'unknown',
]);
const KIND_SET = new Set(MEDIA_KINDS);

/**
 * Values the config held before the fixed list, still accepted: `books` is
 * `book`. (`talks` and `music` are already on the list.)
 */
const LEGACY_ALIASES = Object.freeze({ books: 'book' });

/** Kinds heard in their own order: the queue keeps the container's order and never shuffles. */
export const IN_ORDER_KINDS = Object.freeze(new Set(['course', 'book', 'talks', 'poems', 'scripture']));

/** The Plex label prefix that names a kind (`kind:course`). */
export const KIND_LABEL_PREFIX = 'kind:';

/**
 * A value from config, a manifest or a label as a kind on the list, or null.
 * Trimmed and case-folded; `books` reads as `book`.
 * @param {*} value
 * @returns {string|null}
 */
export function normalizeKind(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!v) return null;
  const kind = LEGACY_ALIASES[v] ?? v;
  return KIND_SET.has(kind) ? kind : null;
}

/** Whether a kind plays in its own order. */
export function isInOrderKind(kind) {
  return IN_ORDER_KINDS.has(kind);
}

/**
 * `play_on_demand.library_kinds` → Map of lower-cased library key (title or
 * section id) → kind. Values off the list (and malformed config) are left out.
 * @param {Object|null|undefined} config
 * @returns {Map<string,string>}
 */
export function libraryKindsMap(config) {
  const kinds = new Map();
  if (!config || typeof config !== 'object' || Array.isArray(config)) return kinds;
  for (const [key, value] of Object.entries(config)) {
    const kind = normalizeKind(value);
    if (kind) kinds.set(String(key).trim().toLowerCase(), kind);
  }
  return kinds;
}

/** The kind a `kind:<kind>` label names, or null. The first valid label wins. */
export function kindFromLabels(labels) {
  if (!Array.isArray(labels)) return null;
  for (const label of labels) {
    const text = typeof label === 'string' ? label : label?.tag;
    if (typeof text !== 'string') continue;
    const t = text.trim().toLowerCase();
    if (!t.startsWith(KIND_LABEL_PREFIX)) continue;
    const kind = normalizeKind(t.slice(KIND_LABEL_PREFIX.length));
    if (kind) return kind;
  }
  return null;
}

/** The one `kind:<kind>` label that names the kind of these labels' item, or null. */
export function kindLabelIn(labels) {
  const kind = kindFromLabels(labels);
  return kind ? `${KIND_LABEL_PREFIX}${kind}` : null;
}

/** The kind the item's source declares (`metadata.mediaKind`, else `metadata.libraryKind`), or null. */
export function declaredKind(meta) {
  return normalizeKind(meta?.mediaKind) ?? normalizeKind(meta?.libraryKind);
}

/** The library's configured kind, by section id first, then exact title; or null. */
export function configuredLibraryKind(meta, kinds) {
  if (!kinds || typeof kinds.get !== 'function') return null;
  const sectionId = meta?.librarySectionID ?? meta?.sectionId;
  const id = sectionId != null && sectionId !== '' ? String(sectionId).trim().toLowerCase() : null;
  const title = typeof meta?.librarySectionTitle === 'string' && meta.librarySectionTitle.trim()
    ? meta.librarySectionTitle.trim().toLowerCase() : null;
  return (id && kinds.get(id)) || (title && kinds.get(title)) || null;
}

/**
 * An item's kind and where it came from.
 * @param {{metadata?: Object}} item
 * @param {Map<string,string>} [kinds] - libraryKindsMap(play_on_demand.library_kinds)
 * @returns {{kind: string, from: 'label'|'declared'|'library'|'default'|'none'}}
 */
export function resolveKindWithSource(item, kinds = new Map()) {
  const meta = item?.metadata ?? {};
  const label = kindFromLabels(meta.labels);
  if (label) return { kind: label, from: 'label' };
  const declared = declaredKind(meta);
  if (declared) return { kind: declared, from: 'declared' };
  const library = configuredLibraryKind(meta, kinds);
  if (library) return { kind: library, from: 'library' };
  const fallback = normalizeKind(meta.defaultKind);
  if (fallback) return { kind: fallback, from: 'default' };
  return { kind: 'unknown', from: 'none' };
}

/** An item's kind (see resolveKindWithSource). */
export function resolveKind(item, kinds = new Map()) {
  return resolveKindWithSource(item, kinds).kind;
}

/**
 * The older three-word audio family a kind belongs to (`music`, `books`, `talks`),
 * for the wire fields that already carry it (`/catalog/audio-libraries` `kind`,
 * Continue listening's row `kind`): books and scripture are `books`; talks, courses
 * and poems are `talks`; anything else is `music`.
 * @param {string|null} kind
 * @returns {'music'|'books'|'talks'}
 */
export function audioFamilyOf(kind) {
  if (kind === 'book' || kind === 'scripture') return 'books';
  if (kind === 'talks' || kind === 'course' || kind === 'poems') return 'talks';
  return 'music';
}

export default {
  MEDIA_KINDS, IN_ORDER_KINDS, normalizeKind, isInOrderKind, libraryKindsMap,
  kindFromLabels, kindLabelIn, declaredKind, configuredLibraryKind, resolveKind, resolveKindWithSource, audioFamilyOf,
};
