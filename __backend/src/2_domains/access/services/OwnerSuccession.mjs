import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from '../value-objects/Membership.mjs';

export const isEligibleOwner = member => member?.active && member.ageClass === 'adult'
  && isAccessIdentifier(member.accountId) && member.roles.includes('owner');

export function installationRolesFor(member, primaryId, assignment) {
  if (!member?.active || member.householdId !== primaryId || member.ageClass !== 'adult'
      || !isAccessIdentifier(member.accountId)) return [];
  if (assignment?.personId === member.personId && assignment?.accountId === member.accountId) return ['installation-owner', 'installation-admin'];
  return member.roles.includes('installation-admin') ? ['installation-admin'] : [];
}

export function requireOwnerContinuity(previous, revised, { ageCorrection = false } = {}) {
  if (!ageCorrection && previous.some(isEligibleOwner) && !revised.some(isEligibleOwner)) {
    throw new DomainInvariantError('The household needs one eligible owner', { code: 'last_owner_required' });
  }
}

export function transferHouseholdOwnership(members, incumbent, successor, revision) {
  if (!isEligibleOwner(incumbent) || !successor?.active || successor.ageClass !== 'adult'
      || !isAccessIdentifier(successor.accountId) || incumbent.personId === successor.personId) {
    throw new DomainInvariantError('The successor must be an eligible adult', { code: 'invalid_successor' });
  }
  const revised = members.map(member => {
    if (member.personId === incumbent.personId) return { ...member, revision, roles: member.roles.filter(role => role !== 'owner') };
    if (member.personId === successor.personId) return { ...member, revision, roles: [...new Set([...member.roles, 'owner'])] };
    return member;
  });
  requireOwnerContinuity(members, revised);
  return revised;
}
