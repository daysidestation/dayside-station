import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createMembershipRuntime } from './memberships.mjs';

export function createAccessFoundation({
  configService, dataService, clock = Date.now, logger,
  catalog = createFoundationActionCatalog(), validateBindings, approvals, domains, installationAuthority,
}) {
  const membershipRuntime = createMembershipRuntime({ configService, dataService, clock, logger });
  const policies = new YamlAccessPolicyStore({ dataService, catalog, logger, validateBindings });
  const accessService = new AccessService({
    memberships: membershipRuntime.directory, policies, catalog, clock, logger, approvals, domains, installationAuthority,
  });
  return { ...membershipRuntime, catalog, policies, accessService };
}
