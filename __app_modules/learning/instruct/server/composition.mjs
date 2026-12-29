import { PublishProgram } from './application/usecases/PublishProgram.mjs';
import { ProgramStore } from './adapters/ProgramStore.mjs';
import { SchoolRead } from './adapters/SchoolRead.mjs';
import { ReadCourses } from './application/usecases/ReadCourses.mjs';
import { ReadToday } from './application/usecases/ReadToday.mjs';
import { ReadPerson } from './application/usecases/ReadPerson.mjs';
import { instructRouter } from './api/instruct.mjs';

export { authorize } from './application/access.mjs';

export function createInstructRouter({ householdId, iam, schoolLearnerDirectory, schoolReads, completion, studyDay, clock, programPath, logger }) {
  const school = new SchoolRead({ householdId, directory: schoolLearnerDirectory, completion, studyDay, ...schoolReads });
  const deps = { school, householdId, clock, iam };
  const providers = new Map([
    ['instruct.prompt', config => Boolean(config.instructions) && !config.material],
    ['school.lesson', config => config.material?.owner === 'school'],
  ]);
  const programs = new PublishProgram({ ...deps, providers, logger, store: new ProgramStore({ path: programPath }) });
  return instructRouter({ programs, readCourses: new ReadCourses(deps), readToday: new ReadToday(deps), readPerson: new ReadPerson(deps), logger });
}
