import { BuildMetadataSource } from '#adapters/runtime/BuildMetadataSource.mjs';
import { createInstalledBrowserCutover } from './installedBrowserCutover.mjs';
import { createAccessInventory } from './inventory.mjs';
import { checkSurfaceCoverage } from './surfaceCatalog.mjs';

export function createOperatorCutover({
  configService, dataService, scopedAuth, surfaceReady = () => false,
  mountedOperations = () => [], credentialReady, inventoryOptions,
  build = new BuildMetadataSource(), clock = Date.now,
}) {
  const mapped = (host, householdId) => {
    const mappings = dataService.system.readStrictEntry('config/domains').value?.domain_mapping ?? {};
    if (typeof host !== 'string') return false;
    const ids = new Set(Object.entries(mappings)
      .filter(([name]) => name.toLowerCase() === host.toLowerCase()).map(([, id]) => id));
    return ids.size === 1 && (householdId ? ids.has(householdId) : configService.householdExists([...ids][0]));
  };
  const inventory = inventoryOptions?.logStoreUrl
    ? createAccessInventory({ configService, ...inventoryOptions }) : null;
  return createInstalledBrowserCutover({
    configService, dataService, scopedAuth, inventory, surfaceReady, clock, credentialReady,
    sourceIdentity: () => build.diagnosticIdentity(),
    runtimeHostMapped: mapped,
    checkCoverage() {
      const mounted = mountedOperations();
      if (!scopedAuth || !mounted?.length) return { ok: false };
      return checkSurfaceCoverage({ catalog: scopedAuth.catalog, mounted });
    },
    factorReady({ householdId, rehearsal, sourceDigest }) {
      const factors = scopedAuth?.accountFactors;
      if (!factors || rehearsal?.passed !== true || rehearsal.sourceDigest !== sourceDigest
          || !Number.isSafeInteger(rehearsal.at) || rehearsal.at > clock()
          || rehearsal.at < clock() - 7 * 86400000) return false;
      const owner = scopedAuth.directory.member(householdId, rehearsal.personId);
      if (!owner?.active || owner.ageClass !== 'adult' || !owner.roles.includes('owner')
          || !owner.accountId || scopedAuth.eligibilityConflicts(householdId, owner)) return false;
      const current = factors.repository.read(owner.accountId);
      if (!current.factor || current.revision !== rehearsal.factorRevision) return false;
      const origins = [...factors.origins].filter(([origin]) => mapped(new URL(origin).host, householdId));
      return origins.length > 0 && origins.every(([origin, rpId]) =>
        rehearsal.origins?.[origin] === rpId
        && (current.factor.method === 'totp' || (current.factor.method === 'passkey' && current.factor.rpId === rpId)));
    },
  });
}
