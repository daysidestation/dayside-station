import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { authorize } from '../access.mjs';

export class ReadToday {
  constructor({ school, householdId, clock }) {
    Object.assign(this, { school, householdId, clock });
  }

  async execute({ identity, householdId }) {
    const target = { householdId, now: this.clock() };
    if (householdId !== this.householdId || authorize(identity, 'instruct.today.read', target) !== 'allow') {
      throw new ApplicationError('Access denied', { code: 'instruct_denied' });
    }
    return this.school.today(target);
  }
}
