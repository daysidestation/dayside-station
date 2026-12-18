import { isAccessIdentifier, normalizeLoginAlias } from '#domains/access/value-objects/Membership.mjs';
import { isEligibleOwner } from '#domains/access/services/OwnerSuccession.mjs';

export function hasEligibleSuccessor(members, departingId) {
  return (members ?? []).some(member => member.personId !== departingId && isEligibleOwner(member));
}

export class MembershipDirectory {
  constructor({ memberships, householdExists = () => true, acceptsHome = () => true }) {
    this.memberships = memberships;
    this.acceptsHome = acceptsHome;
    this.householdExists = householdExists;
  }

  snapshot(householdId) {
    if (!isAccessIdentifier(householdId) || !this.householdExists(householdId)) return null;
    return this.memberships.read(householdId);
  }

  #find(householdId, predicate) {
    const member = this.snapshot(householdId)?.members.find(row => row.active && predicate(row));
    return member && this.acceptsHome(householdId, member.personId) ? member : null;
  }

  member(householdId, personId) {
    return this.#find(householdId, member => member.personId === personId);
  }

  forAccount(householdId, accountId) {
    return accountId ? this.#find(householdId, member => member.accountId === accountId) : null;
  }

  forLogin(householdId, loginName) {
    const alias = normalizeLoginAlias(loginName);
    return alias ? this.#find(householdId, member => member.alias === alias) : null;
  }

  isGuardian(householdId, personId, dependentId) {
    const guardian = this.member(householdId, personId);
    const dependent = this.member(householdId, dependentId);
    return guardian?.ageClass === 'adult' && ['child', 'teen'].includes(dependent?.ageClass)
      && guardian.roles.includes(`guardian.${dependentId}`);
  }

  storageOwner(householdId, storageKey) {
    return this.#find(householdId, member => member.storageKey === storageKey);
  }

  ownsStorageKey(householdId, storageKey) {
    return Boolean(this.storageOwner(householdId, storageKey));
  }
}
