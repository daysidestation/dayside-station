import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { registerWorkloadPolicies } from './workloadPolicies.mjs';

function key({ surfaceId, channel, operation, variant = '' }) {
  return JSON.stringify([surfaceId, channel, operation, variant]);
}

/** Merge the boot capture with the installed owners' current runtime reports. */
export function inspectRuntimeSurfaces(http, readers, onError = () => {}) {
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
  const catalog = new ActionCatalog();
  const workloads = registerWorkloadPolicies(catalog, mounted.filter(row =>
    row.surfaceId === 'unattributed-cli' || row.surfaceId === 'unattributed-job'), { delegatedJobs, scopedCli });
  if (!workloads.mounted.length) return { mounted, opaque, registrations: http.registrations };
  let index = 0;
  const additions = catalog.inventory();
  const registrations = Object.fromEntries(['actions', 'surfaces', 'projections'].map(name =>
    [name, [...http.registrations[name], ...additions[name]]]));
  return {
    mounted: mounted.map(row => row.surfaceId === 'unattributed-cli' || row.surfaceId === 'unattributed-job'
      ? { ...row, ...workloads.mounted[index++] } : row),
    opaque, registrations,
  };
}

/** Reconcile the executable operations recorded from the assembled runtime. */
export function checkSurfaceCoverage({ catalog, mounted, opaque = [] }) {
  const unclassified = [];
  const pendingEnforcement = [];
  const legacyHeld = [];
  const duplicateOperations = [];
  const dataOperationsWithoutProjection = [];
  const effectsWithoutTarget = [];
  const seen = new Set();
  for (const row of mounted) {
    if (seen.has(key(row))) duplicateOperations.push(row);
    seen.add(key(row));

    const entry = catalog.surface(row);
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
  const ok = ![legacyHeld, unclassified, pendingEnforcement, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted, opaque]
    .some(list => list.length);
  return { ok, legacyHeld, unclassified, pendingEnforcement, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted, opaque };
}

/** Read the operator's serialized ActionCatalog without loading executable handlers. */
export function inventoryCatalog({ surfaces, actions = [], projections = [] }) {
  const entries = new Map(surfaces.map(row => [key(row), row]));
  const ids = new Set(actions.map(row => row.id));
  return {
    surfaces: () => surfaces,
    surface: row => entries.get(key(row)),
    action: id => ids.has(id),
    projection: (action, id) => projections.find(row => row.action === action && row.id === id),
  };
}
