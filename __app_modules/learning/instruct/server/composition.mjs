import { SchoolRead } from './adapters/SchoolRead.mjs';
import { ReadToday } from './application/usecases/ReadToday.mjs';
import { instructRouter } from './api/instruct.mjs';

export { authorize } from './application/access.mjs';

export function createInstructRouter({ householdId, schoolLearnerDirectory, completion, studyDay, clock, logger }) {
  const school = new SchoolRead({ householdId, directory: schoolLearnerDirectory, completion, studyDay });
  return instructRouter({ readToday: new ReadToday({ school, householdId, clock }), logger });
}
