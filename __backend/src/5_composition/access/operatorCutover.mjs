import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { hasInventoryOwner } from './releaseInventory.mjs';
import { BuildMetadataSource } from '#adapters/runtime/BuildMetadataSource.mjs';
import { createInstalledBrowserCutover } from './installedBrowserCutover.mjs';
import { createAccessInventory, captureInstalledRelease } from './inventory.mjs';
import { checkSurfaceCoverage } from './surfaceCatalog.mjs';

function releaseDigest() {
  try { return installedBuild(); } catch { return null; }
}

export function createOperatorCutover({
  configService, dataService, scopedAuth, surfaceReady = () => false,
  mountedOperations = () => [], credentialReady, inventoryOptions,
  build = new BuildMetadataSource(), releaseBuild = releaseDigest(), clock = Date.now,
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
  const writer = createInstalledBrowserCutover({
    configService, dataService, scopedAuth, inventory, releaseBuild, surfaceReady, clock, credentialReady,
    sourceIdentity: () => build.diagnosticIdentity(),
    runtimeHostMapped: mapped,
    checkCoverage() {
      const mounted = mountedOperations();
      if (!scopedAuth || !mounted?.length || scopedAuth.catalog.surfaces().some(row => !hasInventoryOwner(row.owner))) return { ok: false };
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
  return {
    preview: async selection => ({ ...await writer.preview(selection), releaseBuild }),
    activate: writer.activate.bind(writer),
    rollback: writer.rollback.bind(writer),
  };
}

// Read-only. Never turn an inventory result into a grant or an activation.
export async function rehearse({ build, households, surfaces }, { operator, observed, snapshot = () => null }) {
  for (const ids of [households, surfaces]) {
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length
        || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/.test(id))) {
      throw new Error('Explicit, distinct rehearsal selections required');
    }
  }
  const runtime = await operator('surface-inventory', null);
  const release = captureInstalledRelease({ build, runtime, observed });
  const operations = [];
  for (const householdId of households) {
    for (const surfaceId of surfaces) {
      const before = await snapshot();
      const report = await operator('preview', { householdId, surfaceId });
      const after = await snapshot();
      const previewWrites = before?.size && after?.size
        ? [...new Set([...before.keys(), ...after.keys()])].filter(path => before.get(path) !== after.get(path)).length
        : null;
      if (report.householdId !== householdId || report.surfaceId !== surfaceId
          || !Number.isSafeInteger(report.revision) || !Array.isArray(report.blockers)
          || !['observe', 'enforce', 'closed'].includes(report.mode)) throw new Error('Invalid operator preview');
      operations.push({
        householdId, surfaceId, mode: report.mode, revision: report.revision,
        build: report.releaseBuild, sourceDigest: report.sourceDigest, previewWrites,
        blockers: report.blockers.map(({ code }) => /^[a-z_]{1,80}$/.test(code) ? code : 'unknown'),
        buildMatches: report.releaseBuild === build,
        ready: release.ready && report.releaseBuild === build && report.ready === true && !report.blockers.length
          && /^[a-f0-9]{64}$/.test(report.sourceDigest ?? '') && report.productionWrites === 0 && previewWrites === 0,
      });
    }
  }
  return { release, inventoryReady: release.ready && operations.every(row => row.buildMatches), operations };
}
