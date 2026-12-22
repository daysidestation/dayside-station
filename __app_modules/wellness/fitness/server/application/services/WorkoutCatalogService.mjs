/** Semantic read/delete facade for the household workout shelf. */
export class WorkoutCatalogService {
  constructor({ workoutRepository, workoutReader = workoutRepository }) {
    this.workoutRepository = workoutRepository;
    this.workoutReader = workoutReader;
  }
  list(householdId) { return this.workoutReader.list(householdId); }
  get(workoutId, householdId) { return this.workoutReader.get(workoutId, householdId); }
  delete(workoutId, householdId) { return this.workoutRepository?.delete(workoutId, householdId) ?? false; }
}
export default WorkoutCatalogService;
