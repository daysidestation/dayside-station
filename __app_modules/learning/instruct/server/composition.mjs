import { SchoolRead } from './adapters/SchoolRead.mjs';
import { ReadCourses } from './application/usecases/ReadCourses.mjs';
import { ReadToday } from './application/usecases/ReadToday.mjs';
import { ReadPerson } from './application/usecases/ReadPerson.mjs';
import { instructRouter } from './api/instruct.mjs';

export { authorize } from './application/access.mjs';

export function createInstructRouter({ householdId, iam, schoolLearnerDirectory, schoolReads, completion, studyDay, clock, logger }) {
  const school = new SchoolRead({ householdId, directory: schoolLearnerDirectory, completion, studyDay, ...schoolReads });
  const deps = { school, householdId, clock, iam };
  return instructRouter({ readCourses: new ReadCourses(deps), readToday: new ReadToday(deps), readPerson: new ReadPerson(deps), logger });
}
