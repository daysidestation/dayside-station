import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ScopedPolicyBindings } from '#apps/auth/ScopedPolicyBindings.mjs';
import { createMembershipRuntime } from './memberships.mjs';

export function createAccessFoundation({
  configService, dataService, clock = Date.now, logger,
  catalog = createFoundationActionCatalog(), bindingCatalogFor, guestFor, approvals, domains, strongSignIn, installationAuthority,
}) {
  const membershipRuntime = createMembershipRuntime({
    configService, dataService, clock, logger,
    validateMemberships: (householdId, roster) => bindings.assertValidMembership(householdId, roster),
  });
  const policies = new YamlAccessPolicyStore({
    dataService, catalog, logger, validateBindings: candidate => bindings.assertValidCandidate(candidate),
  });
  const bindings = new ScopedPolicyBindings({
    policies, memberships: membershipRuntime.directory, guestFor,
    catalogFor(householdId, roster) {
      if (householdId !== null && !configService.householdExists(householdId)) return null;
      const refs = bindingCatalogFor?.(householdId) ?? {};
      return {
        ...refs, action: action => catalog.action(action), members: roster?.members ?? [],
        target(target) {
          if (target.kind === 'person') return roster?.members.some(member => member.personId === target.id) ?? false;
          if (target.kind === 'role') {
            return ['member', 'admin', 'owner'].includes(target.id)
              || roster?.members.some(member => member.roles.includes(target.id)) || refs.target?.(target) === true;
          }
          return refs.target?.(target) === true;
        },
      };
    },
  });
  const accessService = new AccessService({
    memberships: membershipRuntime.directory, policies, catalog, clock, logger, approvals, domains, strongSignIn, installationAuthority,
  });
  return { ...membershipRuntime, catalog, policies, accessService, bindings };
}
