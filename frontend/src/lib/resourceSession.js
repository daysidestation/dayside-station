// The page has one set of credentials for same-origin reads. Retire shared
// work synchronously, before React can mount readers for a new principal.
// Keep credentials out of cache keys, component keys and notifications.
let generation = 0;
let publicOwner;
let scopedOwner;
const listeners = new Set();

export const resourceSession = () => generation;

export function onResourceSessionChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function changeResourceSession() {
  generation++;
  for (const listener of listeners) listener();
}

export function confirmPublicOwner(user, householdId, sessionMode, signedIn) {
  const next = JSON.stringify([householdId, user?.sub, user?.hid, sessionMode, signedIn]);
  if (next === publicOwner) return;
  publicOwner = next;
  scopedOwner = undefined;
  changeResourceSession();
}

export function confirmScopedOwner(next) {
  if (next === scopedOwner) return;
  scopedOwner = next;
  changeResourceSession();
}
