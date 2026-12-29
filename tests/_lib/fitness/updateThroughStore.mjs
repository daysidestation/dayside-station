/**
 * `ISessionDatastore.update` for an in-memory store that has `findById` and
 * `save`. The real store runs the three steps inside the session's write queue.
 */
export function updateThroughStore(store) {
  return async (sessionId, householdId, mutate, { create = false } = {}) => {
    const record = await store.findById(sessionId, householdId);
    if (!record && !create) return null;
    const next = await mutate(record ?? null);
    if (!next) return null;
    await store.save(next, householdId);
    return next;
  };
}
