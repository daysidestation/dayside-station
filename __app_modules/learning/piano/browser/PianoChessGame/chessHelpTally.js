/** The help one chess game has taken: `hints`, `bestMoves` and `takebacks`. */
export const NO_HELP = Object.freeze({ hints: 0, bestMoves: 0, takebacks: 0 });

/** The shape the ladder and the archive speak. */
export const tallyOf = (used) => ({
  hints: used?.hints || 0,
  best_moves: used?.bestMoves || 0,
  takebacks: used?.takebacks || 0,
});

const count = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0);

/** Back from a saved tally. One that is missing (an older save) or odd counts as no help. */
export const helpFromTally = (tally) => ({
  hints: count(tally?.hints), bestMoves: count(tally?.best_moves), takebacks: count(tally?.takebacks),
});

const combine = (pick) => (a, b) => ({
  hints: pick(a.hints, b.hints), bestMoves: pick(a.bestMoves, b.bestMoves), takebacks: pick(a.takebacks, b.takebacks),
});

/** Two saves of one game: counts only grow, so the higher is the later. */
export const laterHelp = combine(Math.max);
export const addHelpCounts = combine((a, b) => a + b);
