/** The final phase always belongs to the normal, independent run. */
export function goldGuidePhases(task, { first, measures, join }) {
  if (!first || task?.track !== 'gold' || task.mode !== 'cued' || task.mastery || task.review
    || task.reason || task.parent || task.depth > 0 || !(task.tempoPercent < 100)
    || !(measures >= 1 && measures <= 8)) return ['echo'];
  return join || measures > 4 ? ['follow', 'echo'] : ['listen', 'follow', 'echo'];
}
