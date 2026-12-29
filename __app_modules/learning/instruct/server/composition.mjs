import { RunStore } from './adapters/RunStore.mjs';
import { Enrollment } from './application/enrollment.mjs';
import { PublishProgram } from './application/usecases/PublishProgram.mjs';
import { ProgramStore } from './adapters/ProgramStore.mjs';
import { SchoolRead } from './adapters/SchoolRead.mjs';
import { ReadCourses } from './application/usecases/ReadCourses.mjs';
import { ReadToday } from './application/usecases/ReadToday.mjs';
import { ReadPerson } from './application/usecases/ReadPerson.mjs';
import { instructRouter } from './api/instruct.mjs';

export { authorize } from './application/access.mjs';

export function createInstructRouter({ householdId, iam, schoolLearnerDirectory, schoolReads, completion, studyDay, clock, programPath, runPath, newId, logger }) {
  const school = new SchoolRead({ householdId, directory: schoolLearnerDirectory, completion, studyDay, ...schoolReads });
  const deps = { school, householdId, clock, iam };
  const providers = new Map([
    ['instruct.prompt', config => Boolean(config.instructions) && !config.material],
    ['school.lesson', config => config.material?.owner === 'school'],
  ]);
  const library = new ProgramStore({ path: programPath });
  const programs = new PublishProgram({ ...deps, providers, logger, store: library });
  const enrollment = new Enrollment({ ...deps, providers, newId, programs: library, store: new RunStore({ path: runPath }) });
  return instructRouter({ programs, enrollment, readCourses: new ReadCourses(deps), readToday: new ReadToday(deps), readPerson: new ReadPerson(deps), logger });
}
