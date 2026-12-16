/**
 * Where Agenda still names a person: a series' people as its program reads
 * them (the people always here, and anyone added to an open date). A closed
 * date is history and keeps its own snapshot, so it does not count.
 */
function namesPerson(entries, person) {
  if (!Array.isArray(entries)) {
    return false;
  }
  return entries.some((entry) => entry?.person?.kind === person.kind && entry.person.id === person.id);
}

export class PersonReferences {
  constructor({ store }) {
    if (!store) {
      throw new Error('Program store required');
    }
    this.store = store;
  }

  /** Every reference, as { seriesId, where: 'program' }. */
  async find({ householdId, person }) {
    const references = [];
    for (const seriesId of await this.store.listSeriesIds({ householdId })) {
      const ids = { householdId, seriesId };
      const program = (await this.store.readProgram(ids))?.document;
      if (namesPerson(program?.people, person)) {
        references.push({ seriesId, where: 'program' });
      }
    }
    return references;
  }
}
