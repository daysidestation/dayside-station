/**
 * What Plex knows about an item's kind, place, people and picture, as the
 * neutral media facts describeMedia reads (spec 2026-12-11): `defaultKind`,
 * `labels`, `itemIndex` / `itemCount` / `parentIndex` / `discCount` and `relations`.
 * The shape of its picture (`plexArtShape`) is put on every row by plexRows.mjs.
 *
 * Plex states its own type defaults here (show → show, movie → film, artist →
 * music, and their children). No kind is ever read from a library or season title.
 *
 * @module content-catalog/adapters/providers/plex/plexMediaFacts
 */
import { credit, treeNode, buildRelations, makersWithOwner, isCompilationOwner } from '../../../domain/media/mediaRelations.mjs';

/** Plex item and section types → the kind Plex is by default. */
const TYPE_DEFAULT_KINDS = Object.freeze({
  show: 'show', season: 'show', episode: 'show',
  movie: 'film',
  artist: 'music', album: 'music', track: 'music',
});

/** The kind a Plex type (item or library section) is by default, or null. */
export function plexDefaultKind(type) {
  return TYPE_DEFAULT_KINDS[type] ?? null;
}

/**
 * The Plex agent that looks nothing up: a film's picture under it is a frame of the film.
 * The other agents without a match (`local://`, `tv.plex.agents.none`) keep the poster
 * beside the file, so only this one says so.
 */
const FRAME_AGENT = 'com.plexapp.agents.none:';

/** The shape of the picture this adapter hands out for an item. */
export function plexArtShape(item) {
  switch (item?.type) {
    case 'track': case 'album': case 'artist': case 'playlist': return 'square';
    case 'episode': return item.thumb ? 'landscape' : 'tall';
    case 'clip': return 'landscape';
    case 'movie': return String(item.guid ?? '').startsWith(FRAME_AGENT) ? 'landscape' : 'tall';
    case 'show': case 'season': return 'tall';
    default: return null;
  }
}

function tags(list) {
  return (Array.isArray(list) ? list : [])
    .map((t) => (typeof t === 'string' ? t : t?.tag))
    .filter((t) => typeof t === 'string' && t.trim())
    .map((t) => t.trim());
}

const plexId = (key) => (key != null && key !== '' ? `plex:${key}` : null);

/**
 * A track's relations: parent = its album, grandparent = the album artist; maker =
 * the track's own performer (`originalTitle`) else the album artist, split into
 * separate names with the album artist's kept whole; composer from its tags. "Various Artists" is never a person and
 * its tree entry says `compilation: true`.
 */
export function plexTrackRelations(item) {
  const owner = typeof item?.grandparentTitle === 'string' ? item.grandparentTitle.trim() : '';
  const tree = [
    treeNode('parent', 'album', { id: plexId(item?.parentRatingKey), title: item?.parentTitle }),
    treeNode('grandparent', 'artist', {
      id: plexId(item?.grandparentRatingKey),
      title: owner,
      ...(isCompilationOwner(owner) ? { compilation: true } : {}),
    }),
  ];
  const makerLine = (typeof item?.originalTitle === 'string' && item.originalTitle.trim()) ? item.originalTitle : owner;
  // The album artist's id belongs to a maker only when the maker is the album artist.
  const credits = makersWithOwner(makerLine, owner)
    .map(({ name, isOwner }) => credit('maker', 'Artist', name, isOwner ? plexId(item?.grandparentRatingKey) : null));
  for (const name of tags(item?.Composer)) credits.push(credit('composer', 'Composer', name));
  return buildRelations({ tree, credits });
}

/** An episode's relations: parent = season, grandparent = show. Credits come later. */
export function plexEpisodeRelations(item) {
  return buildRelations({
    tree: [
      treeNode('parent', 'season', { id: plexId(item?.parentRatingKey), title: item?.parentTitle }),
      treeNode('grandparent', 'show', { id: plexId(item?.grandparentRatingKey), title: item?.grandparentTitle }),
    ],
  });
}

/** A season's or album's relations: parent = its show or artist. */
export function plexContainerRelations(item) {
  if (item?.type === 'season') {
    return buildRelations({ tree: [treeNode('parent', 'show', { id: plexId(item.parentRatingKey), title: item.parentTitle })] });
  }
  if (item?.type === 'album') {
    const owner = typeof item.parentTitle === 'string' ? item.parentTitle.trim() : '';
    return buildRelations({
      tree: [treeNode('parent', 'artist', { id: plexId(item.parentRatingKey), title: owner, ...(isCompilationOwner(owner) ? { compilation: true } : {}) })],
    });
  }
  return null;
}

/** A positive integer, or null. */
function positive(value) {
  const n = Number(value);
  return value != null && value !== '' && Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The media facts to spread into an item's metadata.
 * @param {Object} item - raw Plex metadata
 * @param {{trackCount?: number|null, discCount?: number|null, episodeCount?: number|null}} [opts]
 */
export function plexMediaFacts(item, { trackCount = null, discCount = null, episodeCount = null } = {}) {
  if (!item) return {};
  const facts = {};
  const defaultKind = plexDefaultKind(item.type);
  if (defaultKind) facts.defaultKind = defaultKind;
  if (item.type === 'track') {
    const index = positive(item.index);
    if (index) facts.itemIndex = index;
    // A track's parentIndex is its disc.
    const disc = positive(item.parentIndex);
    if (disc) facts.parentIndex = disc;
    const count = positive(trackCount) ?? positive(item.parentLeafCount);
    if (count) facts.itemCount = count;
    if (positive(discCount)) facts.discCount = positive(discCount);
    facts.relations = plexTrackRelations(item);
  } else if (item.type === 'episode') {
    if (positive(episodeCount)) facts.itemCount = positive(episodeCount);
    facts.relations = plexEpisodeRelations(item);
  } else {
    const relations = plexContainerRelations(item);
    if (relations) facts.relations = relations;
  }
  return facts;
}

export default { plexDefaultKind, plexArtShape, plexTrackRelations, plexEpisodeRelations, plexMediaFacts };
