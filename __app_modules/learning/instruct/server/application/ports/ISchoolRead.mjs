export class ISchoolRead {
  async corrections(householdId) {
    throw new Error('ISchoolRead.corrections must be implemented');
  }

  async materials({ householdId }) {
    throw new Error('ISchoolRead.materials must be implemented');
  }

  async courses({ householdId }) {
    throw new Error('ISchoolRead.courses must be implemented');
  }

  async today({ householdId, now }) {
    throw new Error('ISchoolRead.today must be implemented');
  }

  /** Null for any participant outside this household's current School roster. */
  async person({ householdId, now, participantId, studyDay, days }) {
    throw new Error('ISchoolRead.person must be implemented');
  }
}
