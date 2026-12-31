/**
 * An item's or container's media description: `terms`, `relations` and `art`,
 * from the facts its source put on it and the household's media config.
 *
 * Facts an adapter may put in `metadata` (all optional):
 * - kind: `labels` (Plex `kind:<kind>`), `mediaKind` (declared), `libraryKind`
 *   (older declared form), `librarySectionID` / `librarySectionTitle`, `defaultKind`,
 *   `kindUnread` (a parent whose label could name the kind could not be read)
 * - words: `mediaTerms` (a manifest's override of single words)
 * - place: `itemIndex` (or `number`), `itemCount`, `parentIndex`, `discCount`,
 *   `series.episode` ({number, of}), `year`, `capturedAt` / `originallyAvailableAt`
 * - relations: `relations` ({tree, credits})
 * - art: `width` / `height`, `thumbRatio`, `artShape`, `artSizes`
 *
 * @module content-catalog/domain/media/describeMedia
 */
import { libraryKindsMap, resolveKindWithSource } from './mediaKinds.mjs';
import { termsFor } from './mediaTerms.mjs';
import { relationsOf } from './mediaRelations.mjs';
import { artOf } from './mediaArt.mjs';

/** Types that are containers, whatever `itemType` says (Plex playlists are listed as leaves). */
const CONTAINER_TYPES = new Set(['season', 'show', 'artist', 'album', 'playlist', 'collection']);

const typeWord = (type) => (typeof type === 'string' && type.trim() ? type.trim().toLowerCase() : null);

/**
 * The type an item's source states for it, or null. A top-level `type` of collection
 * is a browse level of the text library (its poems, its hymns), whose kind has its own
 * word; a source's collection (Plex) says so in `metadata.type`.
 */
function statedType(item) {
  const own = typeWord(item?.metadata?.type);
  if (own) return own;
  const outer = typeWord(item?.type);
  return outer === 'collection' ? null : outer;
}

/**
 * Null for a leaf; for a container, the level its words are taken from (null: its
 * kind's own row). `sourceType` says what a container stands for when its `type` says
 * something else: a library section's type is what it holds (artist, show), so it has
 * no level; a playlist or season answered as a show card keeps its own.
 * @returns {{level: string|null}|null}
 */
function containerOf(item) {
  const type = statedType(item);
  if (item?.itemType !== 'container' && !CONTAINER_TYPES.has(type)) return null;
  const sourceType = item?.metadata?.sourceType;
  if (sourceType === 'librarySection') return { level: null };
  if (sourceType === 'playlist' || sourceType === 'season') return { level: sourceType };
  return { level: type };
}

const intOrNull = (v) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isInteger(n) ? n : null;
};

/**
 * Where the item is, from its own facts; `context` (its place in the list it was
 * answered in) is used only when the item has no index of its own, so a
 * playlist's count never reads as an album's.
 */
export function positionOf(item, context = null) {
  const meta = item?.metadata ?? {};
  const ownIndex = intOrNull(meta.itemIndex) ?? intOrNull(meta.series?.episode?.number) ?? intOrNull(meta.number);
  const ownCount = intOrNull(meta.itemCount) ?? intOrNull(meta.series?.episode?.of);
  const useContext = ownIndex == null && context && intOrNull(context.index) != null;
  return {
    index: useContext ? intOrNull(context.index) : ownIndex,
    count: useContext ? intOrNull(context.count) : ownCount,
    parentIndex: intOrNull(meta.parentIndex) ?? intOrNull(meta.series?.season?.number),
    groupCount: intOrNull(meta.discCount),
    year: intOrNull(meta.year),
    duration: Number.isFinite(item?.duration) ? item.duration : null,
    date: meta.capturedAt ?? meta.localDateTime ?? meta.originallyAvailableAt ?? null,
  };
}

/**
 * An item with no count of its own, started from its own parent (a track from its
 * album), counts in that parent. The count is the queue's length, which stands for
 * the parent's own only then, so it is never used when the item has a count of its
 * own or was started from anything else.
 */
function withParentCount(position, relations) {
  const parent = relations.tree.find((node) => node.role === 'parent');
  const { source } = relations;
  if (position.count != null || !parent?.id || parent.id !== source?.id) return position;
  return { ...position, count: source.count ?? null };
}

/**
 * A container takes its words from its level and has no ordinal. `terms.unsure` is true
 * (and otherwise absent) when the kind is only the source's default because a parent that
 * could name another was not read: the words are to be shown, never kept over better ones.
 * A person is labelled with the kind's own word (an audiobook's maker is its "Author"),
 * whatever the source wrote; a role the kind has no word for keeps the source's.
 * @param {Object} item - a catalog item (entity or plain object with metadata)
 * @param {Object} [opts]
 * @param {Map<string,string>|Object} [opts.libraryKinds] - libraryKindsMap, or the raw config
 * @param {Object|null} [opts.defaultTerms] - play_on_demand.default_terms
 * @param {{index?: number, count?: number}|null} [opts.context] - place in the answered list
 * @param {Object|null} [opts.source] - the launch source (mediaRelations.launchSource)
 * @param {string|null} [opts.kind] - a kind already resolved (a container's from its children)
 * @returns {{terms: Object, relations: Object, art: Object}}
 */
export function describeMedia(item, { libraryKinds = new Map(), defaultTerms = null, context = null, source = null, kind = null } = {}) {
  const kinds = libraryKinds instanceof Map ? libraryKinds : libraryKindsMap(libraryKinds);
  const own = resolveKindWithSource(item, kinds);
  const resolved = kind ?? own.kind;
  const meta = item?.metadata ?? {};
  const unsure = meta.kindUnread === true && own.from === 'default' && resolved === own.kind;
  const relations = relationsOf(item, source);
  const container = containerOf(item);
  const position = container ? {} : withParentCount(positionOf(item, context), relations);
  const terms = termsFor(resolved, { override: meta.mediaTerms ?? null, defaultTerms, position, level: container?.level ?? null });
  return {
    terms: { ...terms, ...(unsure ? { unsure: true } : {}) },
    relations: { ...relations, credits: relations.credits.map((person) => ({ ...person, label: terms.roles[person.role] ?? person.label })) },
    art: artOf(item, resolved),
  };
}

export default { describeMedia, positionOf };
