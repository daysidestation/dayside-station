// Public face: media kinds, terms, relations and art hints (spec 2026-12-11).
// Domain only, so adapters and other domains may import it. The application
// service that describes items for the wire (MediaDescriber) has its own face,
// media-describer.mjs, for composition and application callers.
export {
  MEDIA_KINDS, IN_ORDER_KINDS, normalizeKind, isInOrderKind, libraryKindsMap,
  kindFromLabels, resolveKind, audioFamilyOf,
} from './domain/media/mediaKinds.mjs';
export { TERM_KEYS, termsFor, termsRow, renderOrdinal, validateTermsOverride } from './domain/media/mediaTerms.mjs';
export { describeMedia, positionOf } from './domain/media/describeMedia.mjs';
export { launchSource, credit, treeNode, buildRelations, splitMakerNames, isCompilationOwner } from './domain/media/mediaRelations.mjs';
export { artOf, shapeFromSize, withArt } from './domain/media/mediaArt.mjs';
// The Library's shelf kinds laid over play_on_demand.library_kinds (media/library.yml).
export { playOnDemandWithShelfKinds, mediaLibraryKinds } from './domain/library/library.mjs';
