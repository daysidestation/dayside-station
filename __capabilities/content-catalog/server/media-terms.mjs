// Public face: media kinds, terms, relations and art hints (spec 2026-12-11).
export {
  MEDIA_KINDS, IN_ORDER_KINDS, normalizeKind, isInOrderKind, libraryKindsMap,
  kindFromLabels, resolveKind, audioFamilyOf,
} from './domain/media/mediaKinds.mjs';
export { TERM_KEYS, termsFor, termsRow, renderOrdinal, validateTermsOverride } from './domain/media/mediaTerms.mjs';
export { describeMedia, positionOf } from './domain/media/describeMedia.mjs';
export { launchSource, credit, treeNode, buildRelations, splitMakerNames, isCompilationOwner } from './domain/media/mediaRelations.mjs';
export { artOf, shapeFromSize } from './domain/media/mediaArt.mjs';
export { MediaDescriber, plainMediaDescriber } from './application/MediaDescriber.mjs';
// The Library's shelf kinds laid over play_on_demand.library_kinds (media/library.yml).
export { playOnDemandWithShelfKinds, mediaLibraryKinds } from './domain/library/library.mjs';
