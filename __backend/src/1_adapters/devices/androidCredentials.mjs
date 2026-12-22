import { androidToken } from '#shared/contracts/androidCredentials.mjs';
export { androidToken, needsRecovery } from '#shared/contracts/androidCredentials.mjs';

// Providers rate-limit and coalesce refreshes. Synchronous WebSocket constructors
// use the current snapshot while a background refresh populates the next one.
export function androidCredentialSource(service, ref, id, householdId) {
  const args = householdId === undefined ? [ref] : [ref, householdId];
  const read = recovery => androidToken(ref && service?.getHouseholdAuth?.(...args)?.[id], recovery);
  const refresh = async () => {
    if (ref) await service?.refreshHouseholdAuth?.(...args);
  };
  return Object.assign(async recovery => {
    await refresh();
    return read(recovery);
  }, { read, refresh });
}
