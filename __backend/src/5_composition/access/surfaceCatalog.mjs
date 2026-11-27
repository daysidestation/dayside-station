function key({ surfaceId, channel, operation }) {
  return JSON.stringify([surfaceId, channel, operation]);
}

/** Reconcile the executable operations recorded from the assembled runtime. */
export function checkSurfaceCoverage({ catalog, mounted }) {
  const unclassified = [];
  const duplicateOperations = [];
  const dataOperationsWithoutProjection = [];
  const effectsWithoutTarget = [];
  const seen = new Set();
  for (const row of mounted) {
    if (seen.has(key(row))) duplicateOperations.push(row);
    seen.add(key(row));

    const entry = catalog.surface(row);
    if (!entry || !catalog.action(entry.action)) {
      unclassified.push(row);
      continue;
    }
    if (entry.kind === 'data' && !catalog.projection(entry.action, entry.projectionId)) dataOperationsWithoutProjection.push(row);
    if (entry.kind === 'command' && !entry.effectTarget) effectsWithoutTarget.push(row);
  }
  const unmounted = catalog.surfaces().filter(entry => !seen.has(key(entry)));
  const ok = ![unclassified, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted]
    .some(list => list.length);
  return { ok, unclassified, duplicateOperations, dataOperationsWithoutProjection, effectsWithoutTarget, unmounted };
}
