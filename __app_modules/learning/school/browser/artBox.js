/**
 * The box each artwork shape is actually drawn in, in CSS px (School.scss).
 * Named here rather than inline at each call site so the request size and the
 * layout stay in one place — if a grid column changes, this is what to update.
 */
export const ART_BOX = {
  gridPoster: [240, 360],   // .school-materials__grid tile, aspect-ratio 2/3
  gridSquare: [240, 240],   // .school-materials__tile--square (a collection)
  detailPoster: [230, 345], // .school-material-detail__poster (max-width 230)
  unitThumb: [240, 135],    // .school-material-detail__thumb, aspect-ratio 16/9
  launchPoster: [248, 372], // .school-selfservice-card__poster (art column caps at 15.5rem)
  launchStill: [248, 140],  // .school-selfservice-card__still, aspect-ratio 16/9, same column
  readingShelf: [205, 205], // .reading-session__recent-card cover, aspect-ratio 1 (square sleeves)
  readingSuggestion: [260, 260], // .reading-session__suggestion-cover, 24vh square on the 1080-tall panel
};
