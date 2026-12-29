/**
 * What a logged strength run proves about ONE learner, in the terms a School
 * course is scored in.
 *
 * SETS ARE STEPS. The runner walks `expandWorkout`, which makes one work step
 * for each set of each exercise in each round. It reports every work step it
 * finished, and `makeStrengthRun` counts those reports into `setsCompleted`. So
 * one completed step is one completed set, not one exercise and not one rep.
 *
 * `plannedSteps` has the writer's own limit: a run records only the exercises
 * that were reached, so it is the prescribed sets of those exercises and can be
 * less than the whole workout.
 *
 * @param {Object} run - a block written by `makeStrengthRun`
 * @param {string} learnerId
 * @returns {{workoutId: string|null, completedSteps: number, plannedSteps: number}|null}
 *   null when the run does not name the learner as a participant
 */
export function strengthEvidence(run, learnerId) {
  if (!learnerId || !Array.isArray(run?.participants) || !run.participants.includes(learnerId)) return null;
  const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  return {
    workoutId: run.workoutId != null && run.workoutId !== '' ? String(run.workoutId) : null,
    completedSteps: count(run.setsCompleted),
    plannedSteps: count(run.setsPlanned),
  };
}

export default strengthEvidence;
