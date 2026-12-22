/**
 * How much help a Checkers or Connect Four win may take and still count for the
 * weekly level gem (owner, 2026-12-22). A hint counts once per position. Past
 * the limit the game is still played, still climbs the ladder and still dates a
 * first win: only the week's contest leaves it out. Shared by the board, which
 * says so as it happens, and the evidence rule, which decides it.
 */
export const MAX_GEM_HINTS = 3;

/** A record from before hints were counted took none. */
export const hintsKeepGem = (hints) => (hints ?? 0) <= MAX_GEM_HINTS;

export default { MAX_GEM_HINTS, hintsKeepGem };
