import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayRead } from '../access.mjs';

export class ReadToday {
  constructor({ school, householdId, clock, iam }) {
    Object.assign(this, { school, householdId, clock, iam });
  }

  async execute({ identity, householdId }) {
    const target = { householdId, now: this.clock() };
    const action = 'instruct.today.read';
    if (householdId !== this.householdId || !await mayRead(this.iam, identity, action, target)) {
      throw new ApplicationError('Access denied', { code: 'instruct_denied' });
    }
    return this.school.today(target);
  }
}
