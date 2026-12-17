// Only legacy entries may share authority. A partial migration must fail closed.
export function androidToken(entry = {}, recovery = false) {
  if (!entry || typeof entry !== 'object') return '';
  if ('controlToken' in entry || 'recoveryToken' in entry) {
    if (!entry.controlToken || !entry.recoveryToken || entry.controlToken === entry.recoveryToken) return '';
    return recovery ? entry.recoveryToken : entry.controlToken;
  }
  return entry.token || '';
}

export function needsRecovery(method, path) {
  const route = path.split('?')[0];
  return route.startsWith('/debug/') || (method === 'POST' && (
    route.startsWith('/lockdown/owner/') ||
    ['/device-owner/release', '/payload', '/payload/rollback', '/update'].includes(route)
  ));
}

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
