function conflictsFor(homes) {
  const errors = [];
  if (homes.filter(home => home.primary).length !== 1) errors.push({ code: 'invalid_primary_count' });
  const households = new Set();
  const people = new Set();
  for (const { householdId, personIds } of homes) {
    if (households.has(householdId)) errors.push({ code: 'duplicate_household', householdId });
    households.add(householdId);
    for (const personId of personIds) {
      if (people.has(personId)) errors.push({ code: 'duplicate_person_home', personId });
      people.add(personId);
    }
  }
  return errors;
}

export class HomeRegistry {
  constructor({ store, digest, source }) {
    this.source = source;
    this.store = store;
    this.digest = digest;
  }

  #current() {
    const current = this.store.read();
    if (current && conflictsFor(current.homes).length) throw new Error('Invalid stored homes');
    return current;
  }

  previewHomes(source = this.source.read()) {
    const current = this.#current();
    const homes = source.map(({ householdId, primary, people }) => ({
      householdId, primary, personIds: people.map(person => person.personId),
    }));
    const conflicts = conflictsFor(homes);
    for (const { householdId, people } of source) {
      for (const { conflict, personId } of people) {
        if (conflict) conflicts.push({ code: conflict, householdId, personId });
      }
    }
    // This is a bootstrap import. Later changes require a separate membership operation.
    if (current && this.digest(current.homes) !== this.digest(homes)) {
      conflicts.push({ code: 'home_registry_changed' });
    }
    const revision = current?.revision ?? 0;
    return { homes, conflicts, revision, digest: this.digest([revision, source]) };
  }

  commitHomes(digest) {
    const preview = this.previewHomes();
    const { homes, revision, conflicts } = preview;
    if (digest !== preview.digest || conflicts.length || revision !== 0) {
      throw new Error('Invalid or stale home import');
    }
    this.store.write({ homes, revision: revision + 1 }, revision);
    return { revision: revision + 1, personIds: homes.flatMap(home => home.personIds) };
  }

  homeOf(personId) {
    return this.#current()?.homes.find(home => home.personIds.includes(personId))?.householdId ?? null;
  }
}
