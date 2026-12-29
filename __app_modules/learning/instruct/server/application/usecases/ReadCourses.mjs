import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayRead } from '../access.mjs';

export class ReadCourses {
  constructor({ school, householdId, clock, iam }) {
    Object.assign(this, { school, householdId, clock, iam });
  }

  async execute({ identity, householdId, checkOnly }) {
    const target = { householdId, now: this.clock() };
    const action = 'instruct.courses.read';
    if (householdId !== this.householdId || !await mayRead(this.iam, identity, action, target)) {
      throw new ApplicationError('Access denied', { code: 'instruct_denied' });
    }
    return checkOnly ? { courses: [] } : this.school.courses(target);
  }
}
