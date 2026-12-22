import { isDeepStrictEqual } from 'node:util';
import { matchesRegisteredDispatch, matchesSocketObservation, matchesWorkloadObservation, registeredBindingDTO } from './registeredDispatch.mjs';
import { matchesBrowserRegistration } from './browserEntryContract.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { registerWorkloadPolicies } from './workloadPolicies.mjs';

function key({ surfaceId, channel, operation, variant = '' }) {
  return JSON.stringify([surfaceId, channel, operation, variant]);
}

/** Merge the boot capture with the installed owners' current runtime reports. */
export function inspectRuntimeSurfaces(http, readers, onError = () => {}, liveCatalog = null, installWorkloads = false) {
  if (!http) return null;
  const mounted = [...http.mounted];
  let delegatedJobs = false;
  let scopedCli = false;
  const opaque = [...http.opaque];
  for (const channel of ['spa', 'ws', 'cli', 'job', 'mqtt']) {
    try {
      const report = readers.get(channel)?.(http.mounted);
      if (Array.isArray(report?.mounted) && Array.isArray(report.opaque)) {
        if (channel === 'cli') scopedCli = report.scopedCli === true;
        if (channel === 'job') delegatedJobs = report.delegatedJobs === true;
        mounted.push(...report.mounted);
        opaque.push(...report.opaque);
        continue;
      }
    } catch (error) {
      onError(channel, error?.code ?? 'inventory_unavailable');
    }
    opaque.push({ channel, reason: 'runtime_inventory_unavailable' });
  }
  const catalog = installWorkloads && liveCatalog ? liveCatalog : new ActionCatalog();
  const workloads = registerWorkloadPolicies(catalog, mounted.filter(row =>
    row.channel === 'cli' || row.channel === 'job'), { delegatedJobs, scopedCli });
  if (!workloads.mounted.length) return { mounted, opaque, registrations: liveCatalog?.inventory() ?? http.registrations };
  let index = 0;
  const additions = catalog.inventory();
  const registrations = liveCatalog ? liveCatalog.inventory() : {
    ...http.registrations,
    actions: [...new Map([...http.registrations.actions, ...additions.actions].map(row => [row.id, row])).values()],
    surfaces: [...new Map([...http.registrations.surfaces, ...additions.surfaces].map(row => [key(row), row])).values()],
    projections: [...new Map([...http.registrations.projections, ...additions.projections].map(row => [JSON.stringify([row.action, row.id]), row])).values()],
  };
  return {
    mounted: mounted.map(row => row.channel === 'cli' || row.channel === 'job'
      ? { ...row, ...workloads.mounted[index++] } : row),
    opaque, registrations,
  };
}

/** Reconcile the executable operations recorded from the assembled runtime. */
export function checkSurfaceCoverage({ catalog, mounted, opaque = [] }) {
  const unclassified = [];
  const unboundTerminal = [];
  const pendingEnforcement = [];
  const legacyHeld = [];
  const duplicateOperations = [];
  const dataOperationsWithoutProjection = [];
  const effectsWithoutTarget = [];
  const seen = new Set();
  const expanded = mounted.flatMap(raw => {
    const row = raw.mountedOperation ? { ...raw, operation: raw.mountedOperation, legacyOperation: raw.operation } : raw;
    const variants = row.variants && catalog.contractVariants?.(row).length;
    return variants ? [...(catalog.surface(raw) ? [raw] : []), ...row.variants.map(variant => ({ ...row, variant }))] : [row];
  });
  for (const row of expanded) {
    if (seen.has(key(row))) duplicateOperations.push(row);
    seen.add(key(row));

    if (row.unboundTerminal) { unboundTerminal.push(row); continue; }
    const contract = catalog.contractOperation?.(row);
    if (contract?.registeredDispatch && (!matchesRegisteredDispatch(contract, catalog.surface(row))
        || !isDeepStrictEqual(row.mountedBinding, registeredBindingDTO(catalog.surface(row)))
        || row.channel === 'ws' && !matchesSocketObservation(contract, row)
        || ['cli', 'job'].includes(row.channel) && !matchesWorkloadObservation(contract, row))) {
      unclassified.push(row);
      continue;
    }
    if (contract?.browserEntry && (row.browserRender !== contract.browserEntry.render
        || row.developmentOnly !== (contract.surfaceId === 'development-only')
        || contract.browserEntry.retainRegistration && !matchesBrowserRegistration(contract, catalog.surface(row)))) {
      unclassified.push(row);
      continue;
    }
    if (contract && !contract.registeredDispatch && (contract.access === 'public' || contract.access === 'protected' && catalog.action(contract.action)
        || contract.access === 'refused' && row.unavailable === true)) continue;
    const legacyKey = row.legacyOperation ? { ...row, operation: row.legacyOperation } : null;
    const entry = catalog.surface(row) ?? (legacyKey && catalog.surface(legacyKey));
    if (entry && legacyKey) seen.add(key(legacyKey));
    if (entry?.kind === 'legacy-held') {
      legacyHeld.push(row);
      continue;
    }
    const classified = entry?.kind === 'unavailable'
      ? row.unavailable === true
      : ['data', 'command'].includes(entry?.kind) && catalog.action(entry.action);
    if (!classified) {
      if (!entry && row.inheritedPolicy) pendingEnforcement.push(row);
      else unclassified.push(row);
      continue;
    }
    if (entry.kind === 'data' && !catalog.projection(entry.action, entry.projectionId)) dataOperationsWithoutProjection.push(row);
    if (entry.kind === 'command' && !entry.effectTarget) effectsWithoutTarget.push(row);
  }
  const unmounted = catalog.surfaces().filter(entry => !seen.has(key(entry)));
  const ok = ![legacyHeld, unclassified, unboundTerminal, pendingEnforcement, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted, opaque]
    .some(list => list.length);
  return { ok, legacyHeld, unclassified, unboundTerminal, pendingEnforcement, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted, opaque };
}

/** Read the operator's serialized ActionCatalog without loading executable handlers. */
export function inventoryCatalog({ surfaces, actions = [], projections = [], contracts = [] }) {
  const entries = new Map(surfaces.map(row => [key(row), row]));
  const contractEntries = new Map(contracts.map(row => [key(row), row]));
  const ids = new Set(actions.map(row => row.id));
  return {
    surfaces: () => surfaces,
    surface: row => entries.get(key(row)),
    contractOperation: row => contractEntries.get(key(row)),
    contractVariants: row => contracts.filter(entry => key({ ...entry, variant: '' }) === key({ ...row, variant: '' })),
    action: id => ids.has(id),
    projection: (action, id) => projections.find(row => row.action === action && row.id === id),
  };
}
