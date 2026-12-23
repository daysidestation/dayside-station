// polishAwards.js — how a piece's Polish diamond is drawn wherever it is shown
// (run summary, home strip, passage board): a pale stone.
export const POLISH_DIAMOND_COLOR = '#cfe8f7';

/**
 * The stone a piece shows for its Polish awards (`{ diamond }`): the diamond once
 * earned, else nothing. An answer kept from an older server may still name the
 * retired gem; it is not drawn.
 */
export function polishStone(awards) {
  return awards?.diamond === true ? { kind: 'diamond', color: POLISH_DIAMOND_COLOR, label: 'Polish diamond' } : null;
}
