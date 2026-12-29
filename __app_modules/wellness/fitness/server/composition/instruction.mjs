import { PrepareWorkoutRun } from '../application/usecases/PrepareWorkoutRun.mjs';
import { fitnessInstruction } from '../application/FitnessInstruction.mjs';

export function createFitnessInstruction(deps) {
  return fitnessInstruction({ ...deps, runner: new PrepareWorkoutRun({ ...deps, logger: deps.logger ?? {} }) });
}
