import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { createAccessAudit } from '../../../../__capabilities/authorization/server/adapters/AccessAudit.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ScopedPolicyBindings } from '#apps/auth/ScopedPolicyBindings.mjs';
import { createMembershipRuntime } from './memberships.mjs';
import { compileContracts } from './contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { nfcContracts } from './deviceDispatch.mjs';
import { iamContracts } from './policyAdministration.mjs';

// The complete boot assembly selects the installed owners explicitly.
export const installedContracts = Object.freeze({
  owners: Object.freeze([...iamContracts.owners, ...nfcContracts.owners]),
  resolvers: Object.freeze({ ...iamContracts.resolvers, ...nfcContracts.resolvers }),
  httpAdapters: Object.freeze({ ...iamContracts.httpAdapters, ...nfcContracts.httpAdapters }),
});
const emptyContracts = Object.freeze({ owners: Object.freeze([]), resolvers: Object.freeze({}) });

export function createAccessFoundation({
  configService, dataService, clock = Date.now, logger,
  catalog = createFoundationActionCatalog(), bindingCatalogFor, guestFor, approvals, domains, strongSignIn, selectPolicy, installationAuthority,
  contractRegistry = emptyContracts, contractRows, deferContractInstall = false,
}) {
  let ready = !deferContractInstall && !contractRegistry.owners.length;
  function installContracts(rows) {
    const manifests = loadContractManifests(contractRegistry.owners);
    if (!manifests.length) {
      ready = true;
      return { permissions: catalog.permissions(), openApi: catalog.openApi(), issues: [] };
    }
    const compiled = compileContracts({ catalog, manifests, rows, resolvers: contractRegistry.resolvers });
    if (compiled.issues.length) throw new Error('Invalid API contracts: ' + JSON.stringify(compiled.issues));
    ready = true;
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
  return { ...membershipRuntime, audit, catalog, policies, accessService, bindings, authorization, installContracts, contractsReady: () => ready, contractHttpAdapters: contractRegistry.httpAdapters ?? {} };
}
