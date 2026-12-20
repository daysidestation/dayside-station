import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { createAccessAudit } from '../../../../__capabilities/authorization/server/adapters/AccessAudit.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ScopedPolicyBindings } from '#apps/auth/ScopedPolicyBindings.mjs';
import { createMembershipRuntime } from './memberships.mjs';
import { compileContracts } from './contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';

// Owners and their resource resolvers are explicitly installed by composition.
const installedContracts = Object.freeze({ owners: Object.freeze([]), resolvers: Object.freeze({}) });

export function createAccessFoundation({
  configService, dataService, clock = Date.now, logger,
  catalog = createFoundationActionCatalog(), bindingCatalogFor, guestFor, approvals, domains, strongSignIn, selectPolicy, installationAuthority,
  contractRegistry = installedContracts, contractRows,
}) {
  function installContracts(rows) {
    const manifests = loadContractManifests(contractRegistry.owners);
    if (!manifests.length) return { permissions: catalog.permissions(), openApi: catalog.openApi(), issues: [] };
    const compiled = compileContracts({ catalog, manifests, rows, resolvers: contractRegistry.resolvers });
    if (compiled.issues.length) throw new Error('Invalid API contracts: ' + JSON.stringify(compiled.issues));
    return compiled;
  }
  if (contractRows) installContracts(contractRows);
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
  const audit = createAccessAudit(record => dataService.system.writeAtomic(`auth/audit/${record.receipt}`, record), clock);
  const accessService = new AccessService({
    audit,
    memberships: membershipRuntime.directory, policies, catalog, clock, logger, approvals, domains, strongSignIn, selectPolicy, installationAuthority,
  });
  const authorization = ({ authenticate, loaders }) => createAuthorization({ catalog, accessService, authenticate, loaders });
  return { ...membershipRuntime, audit, catalog, policies, accessService, bindings, authorization, installContracts, contractHttpAdapters: contractRegistry.httpAdapters ?? {} };
}
