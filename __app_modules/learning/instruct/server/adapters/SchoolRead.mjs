import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ISchoolRead } from '../application/ports/ISchoolRead.mjs';

export class SchoolRead extends ISchoolRead {
  constructor({ householdId, directory, completion, studyDay }) {
    super();
    Object.assign(this, { householdId, directory, completion, studyDay });
  }

  async today({ householdId, now }) {
    if (!householdId || householdId !== this.householdId) throw new InfrastructureError('School household mismatch');
    const studyDay = this.studyDay(now);
    const learners = this.directory ? await this.directory.listLearners() : [];
    const roster = await Promise.all(learners.map(async ({ id, name }) => {
      const day = await this.completion?.execute({ learnerId: id });
      // A read straddling rollover must never show another day's progress.
      const state = day?.learnerId === id && day.studyDate === studyDay ? day.state : null;
      return { name: name || id, state };
    }));
    return { studyDay, roster };
  }
}
