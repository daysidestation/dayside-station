import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { studyWeek } from '../../domain/studyWeek.mjs';
import { authorize } from '../access.mjs';

export class ReadPerson {
  constructor({ school, householdId, clock }) {
    Object.assign(this, { school, householdId, clock });
  }

  async execute({ identity, householdId, participantId, studyDay }) {
    const target = { householdId, participantId, now: this.clock() };
    if (householdId !== this.householdId || authorize(identity, 'instruct.people.read', target) !== 'allow') {
      throw new ApplicationError('Access denied', { code: 'instruct_denied' });
    }
    if (typeof participantId !== 'string' || !participantId.trim()) {
      throw new ApplicationError('Invalid learner', { code: 'invalid_learner' });
    }
    const result = await this.school.person({ ...target, studyDay, days: studyWeek(studyDay) });
    if (!result) throw new ApplicationError('Learner not enrolled', { code: 'not_enrolled' });
    return result;
  }
}
