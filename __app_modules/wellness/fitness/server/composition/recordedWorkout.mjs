import { SaveRecordedWorkout } from '../application/usecases/SaveRecordedWorkout.mjs';

/** `(workout) => { saved, reason }` over the Fitness router's own session operations. */
export function createRecordedWorkoutSaver({ fitnessRouter, fitnessServices, configService, loadFitnessConfig, householdId }) {
  const members = () => configService.getHouseholdUsers(householdId) ?? [];
  const useCase = new SaveRecordedWorkout({
    sessions: {
      save: input => fitnessRouter.sessionOperations.save(input),
      exists: async id => Boolean(await fitnessServices.sessionService.getSession(id, householdId, { decodeTimeline: false })),
    },
    findPerson: id => (members().includes(id) ? configService.getUserProfile(id) : null),
    loadConfig: () => loadFitnessConfig(householdId),
    getTimezone: () => configService.getHouseholdTimezone(householdId),
    householdId,
  });
  return workout => useCase.execute(workout);
}
