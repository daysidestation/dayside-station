/**
 * An item's or container's media description: `terms`, `relations` and `art`,
 * from the facts its source put on it and the household's media config.
 *
 * Facts an adapter may put in `metadata` (all optional):
 * - kind: `labels` (Plex `kind:<kind>`), `mediaKind` (declared), `libraryKind`
 *   (older declared form), `librarySectionID` / `librarySectionTitle`, `defaultKind`
 * - words: `mediaTerms` (a manifest's override of single words)
 * - place: `itemIndex` (or `number`), `itemCount`, `parentIndex`, `discCount`,
 *   `series.episode` ({number, of}), `year`, `capturedAt` / `originallyAvailableAt`
 * - relations: `relations` ({tree, credits})
 * - art: `width` / `height`, `thumbRatio`, `artShape`
 *
 * @module content-catalog/domain/media/describeMedia
 */
import { libraryKindsMap, resolveKind } from './mediaKinds.mjs';
import { termsFor } from './mediaTerms.mjs';
import { relationsOf } from './mediaRelations.mjs';
import { artOf } from './mediaArt.mjs';

/** Types that are containers, whatever `itemType` says (Plex playlists are listed as leaves). */
const CONTAINER_TYPES = new Set(['season', 'show', 'artist', 'album', 'playlist']);

/** The type an item's source states for it, lower-cased, or null. */
function statedType(item) {
  const type = item?.metadata?.type ?? item?.type;
  return typeof type === 'string' && type.trim() ? type.trim().toLowerCase() : null;
}

/**
 * The level a container's words are taken from, or null for its kind's own row.
 * `sourceType` says what a container stands for when its `type` says something else:
 * a library section's type is what it holds (artist, show), so it has no level; a
 * playlist or season answered as a show card keeps its own.
 */
function levelOf(item) {
  const sourceType = item?.metadata?.sourceType;
  if (sourceType === 'librarySection') return null;
  if (sourceType === 'playlist' || sourceType === 'season') return sourceType;
  return statedType(item);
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
 * album), counts in that parent. Any other launch source's count is not its count.
 */
function withParentCount(position, relations) {
  const parent = relations.tree.find((node) => node.role === 'parent');
  const { source } = relations;
  if (position.count != null || !parent?.id || parent.id !== source?.id) return position;
  return { ...position, count: source.count ?? null };
}

/**
 * A container takes its words from its level and has no ordinal.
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
  const resolved = kind ?? resolveKind(item, kinds);
  const meta = item?.metadata ?? {};
  const relations = relationsOf(item, source);
  const isContainer = item?.itemType === 'container' || CONTAINER_TYPES.has(statedType(item));
  const position = isContainer ? {} : withParentCount(positionOf(item, context), relations);
  return {
    terms: termsFor(resolved, { override: meta.mediaTerms ?? null, defaultTerms, position, level: isContainer ? levelOf(item) : null }),
    relations,
    art: artOf(item, resolved),
  };
}

export default { describeMedia, positionOf };
