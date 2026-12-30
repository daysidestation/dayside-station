// Public face: the application service that attaches terms, relations and art
// to each item and container a route answers (spec 2026-12-11), and the one that
// says (and measures) the shape of each row's picture. The pure media
// vocabulary it is built on is media-terms.mjs.
export { ArtShapes, plainArtShapes } from './application/ArtShapes.mjs';
export { MediaDescriber, plainMediaDescriber } from './application/MediaDescriber.mjs';
