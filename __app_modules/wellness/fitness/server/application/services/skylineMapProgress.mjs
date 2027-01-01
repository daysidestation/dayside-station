export function assertSkylineRider(riderId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(riderId || '')) {
    throw Object.assign(new Error('invalid rider id'), { code: 'INVALID_RIDER' });
  }
}

// Opening a map never saves a reconstructed document. A later change reads the
// rider's file strictly, even after a successful display from the run log.
export async function skylineMapProgress(service, riderId, householdId) {
  if (!riderId) return undefined;
  assertSkylineRider(riderId);
  const store = service.progressStore;
  const { progress, unavailable } = store.findForMap
    ? await store.findForMap(riderId, householdId)
    : { progress: await store.find(riderId, householdId) };
  if (progress && !unavailable) return progress;
  if (unavailable) service.logger.warn?.('fitness.skyline.progress.unavailable', { riderId, householdId });
  try {
    return { ...await service.rebuild(riderId, householdId), ...progress };
  } catch {
    throw Object.assign(new Error('Restore access to the Skyline run log or repair the rider’s progress file.'), {
      code: 'SKYLINE_PROGRESS_UNAVAILABLE',
    });
  }
}
