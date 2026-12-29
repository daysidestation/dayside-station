export class ISchoolRead {
  /** Read the installed household's current study day and learner completion states. */
  async today({ householdId, now }) {
    throw new Error('ISchoolRead.today must be implemented');
  }
}
