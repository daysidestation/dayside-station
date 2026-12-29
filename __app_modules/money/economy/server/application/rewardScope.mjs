// Keep the shared cache intact. Construct a new display result by inclusion.
export function scopedRewards(board, scope) {
  const learners = board.learners.filter(l => scope.subjects.includes(l.learnerId)).map(({ learnerId, name }) => ({ learnerId, name }));
  return { mode: board.mode, week: board.week, learners };
}
