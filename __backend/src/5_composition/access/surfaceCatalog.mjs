function key({ surfaceId, channel, operation }) {
  return JSON.stringify([surfaceId, channel, operation]);
}

/** Merge the boot capture with the installed owners' current runtime reports. */
export function inspectRuntimeSurfaces(http, readers, onError = () => {}) {
  if (!http) return null;
  const mounted = [...http.mounted];
  const opaque = [...http.opaque];
  for (const channel of ['spa', 'ws', 'cli', 'job', 'mqtt']) {
    try {
      const report = readers.get(channel)?.(http.mounted);
      if (Array.isArray(report?.mounted) && Array.isArray(report.opaque)) {
        mounted.push(...report.mounted);
        opaque.push(...report.opaque);
        continue;
      }
    } catch (error) {
      onError(channel, error?.code ?? 'inventory_unavailable');
    }
    opaque.push({ channel, reason: 'runtime_inventory_unavailable' });
  }
  return { mounted, opaque, registrations: http.registrations };
}

/** Reconcile the executable operations recorded from the assembled runtime. */
export function checkSurfaceCoverage({ catalog, mounted, opaque = [] }) {
  const unclassified = [];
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
    if (!entry || (entry.kind === 'unavailable' ? row.unavailable !== true : !catalog.action(entry.action))) {
      unclassified.push(row);
      continue;
    }
    if (entry.kind === 'data' && !catalog.projection(entry.action, entry.projectionId)) dataOperationsWithoutProjection.push(row);
    if (entry.kind === 'command' && !entry.effectTarget) effectsWithoutTarget.push(row);
  }
  const unmounted = catalog.surfaces().filter(entry => !seen.has(key(entry)));
  const ok = ![legacyHeld, unclassified, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted, opaque]
    .some(list => list.length);
  return { ok, legacyHeld, unclassified, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted, opaque };
}
