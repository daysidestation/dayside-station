import { isAccessIdentifier, normalizeLoginAlias } from '#domains/access/value-objects/Membership.mjs';

export class MembershipDirectory {
  constructor({ memberships, householdExists = () => true }) {
    this.memberships = memberships;
    this.householdExists = householdExists;
  }

  snapshot(householdId) {
    if (!isAccessIdentifier(householdId) || !this.householdExists(householdId)) return null;
    return this.memberships.read(householdId);
  }

  #active(householdId) {
    return this.snapshot(householdId)?.members.filter(member => member.active) ?? [];
  }

  member(householdId, personId) {
    return this.#active(householdId).find(member => member.personId === personId) ?? null;
  }

  forAccount(householdId, accountId) {
    return accountId ? this.#active(householdId).find(member => member.accountId === accountId) ?? null : null;
  }

  forLogin(householdId, loginName) {
    const alias = normalizeLoginAlias(loginName);
    return alias ? this.#active(householdId).find(member => member.alias === alias) ?? null : null;
  }

  ownsStorageKey(householdId, storageKey) {
    return this.#active(householdId).some(member => member.storageKey === storageKey);
  }
}
