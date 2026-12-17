export class HouseholdDelegation {
  constructor({ store, directory }) {
    Object.assign(this, { store, directory });
  }

  snapshot() {
    return this.store.read();
  }

  member(state, personId) {
    const homes = state?.homes.filter(home => home.personIds.includes(personId));
    if (homes?.length !== 1) return null;
    const member = this.directory.member(homes[0].householdId, personId);
    return member?.active ? member : null;
  }

  update(state, revision, actor, change) {
    if (!state || state.revision !== revision || !Number.isSafeInteger(revision + 1)) return { ok: false };
    const next = { ...state, ...change, revision: revision + 1, changedBy: actor.id };
    this.store.write(next, revision);
    return { ok: true, revision: next.revision };
  }

  participationFor(personId, hostId, action, now, resource) {
    const state = this.snapshot();
    const member = this.member(state, personId);
    if (!member || !Number.isSafeInteger(now) || member.householdId === hostId
        || !state.homes.some(home => home.householdId === hostId)) return null;
    return state.shares?.find(row => row.personId === personId && row.hostId === hostId
      && row.action === action && (resource === undefined || resource === row.resource)
      && row.memberRevision === member.revision && row.homeId === member.householdId
      && Number.isSafeInteger(row.expiresAt) && row.expiresAt > now) ?? null;
  }
}
