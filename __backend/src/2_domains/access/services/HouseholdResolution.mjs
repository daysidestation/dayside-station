import { EntityNotFoundError, ValidationError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from '../value-objects/Membership.mjs';

const modes = new Set(['observe', 'single', 'strict']);
const ingressKinds = new Set(['browser', 'designated-single', 'service']);
const unknownHousehold = () => new EntityNotFoundError('Household', 'unresolved');

export function resolveHousehold({
  mode, originHouseholdId = null, credentialHouseholdId = null, configuredHouseholds,
  singleHouseholdId = null, ingressKind, fallbackHouseholdId = null,
}) {
  if (!Array.isArray(configuredHouseholds)) {
    throw new ValidationError('Invalid household list', { code: 'invalid_household_resolution' });
  }
  const known = new Set(configuredHouseholds);
  if (!modes.has(mode) || !ingressKinds.has(ingressKind) || !configuredHouseholds.every(isAccessIdentifier)
      || (mode === 'single' && (known.size !== 1 || !known.has(singleHouseholdId)))) {
    throw new ValidationError('Invalid household resolution settings', { code: 'invalid_household_resolution' });
  }
  if ((originHouseholdId !== null && !known.has(originHouseholdId))
      || (credentialHouseholdId !== null && !known.has(credentialHouseholdId))
      || (originHouseholdId && credentialHouseholdId && originHouseholdId !== credentialHouseholdId)) {
    throw unknownHousehold();
  }
  if (ingressKind === 'service') {
    if (!credentialHouseholdId) throw unknownHousehold();
    return credentialHouseholdId;
  }
  if (mode === 'observe') {
    const householdId = originHouseholdId ?? fallbackHouseholdId;
    if (known.has(householdId) && (!credentialHouseholdId || credentialHouseholdId === householdId)) return householdId;
  }
  if (ingressKind === 'browser' && originHouseholdId) return originHouseholdId;
  if (ingressKind === 'designated-single' && mode === 'single') return singleHouseholdId;
  throw unknownHousehold();
}

// Origin is the household selected by trusted ingress, never a client selector.
// Cross-home grants must be evaluated separately before extending this boundary.
export function resolveScope({ origin, actorId, resource = {} }, homeOf) {
  if (!isAccessIdentifier(origin) || !isAccessIdentifier(actorId)) throw unknownHousehold();
  const homeId = homeOf(actorId);
  const ownerId = resource.ownerId ?? origin;
  if (homeId !== origin || ownerId !== origin
      || (resource.householdId ?? origin) !== origin || (resource.personId ?? actorId) !== actorId) {
    throw unknownHousehold();
  }
  return Object.freeze({ homeId, actingId: origin, ownerId, personId: actorId });
}
