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

// A token replacement invalidates any prior public or scoped confirmation.
export function changeResourceSession() {
  publicOwner = undefined;
  scopedOwner = undefined;
  advance();
}

// Stable across reloads. Never persist a token or a scoped session identifier.
export function confirmedStorageOwner() {
  if (scopedOwner !== undefined) {
    if (!scopedOwner) return null;
    const [household, account, person] = JSON.parse(scopedOwner);
    return JSON.stringify(['scoped', household, account, person]);
  }
  if (!publicOwner) return null;
  const [household, subject, home, mode, signedIn] = JSON.parse(publicOwner);
  if (!subject || signedIn === false || mode === 'scoped') return null;
  return JSON.stringify([mode, household, subject, home]);
}

function advance() {
  generation++;
  for (const listener of listeners) listener();
}

export function confirmPublicOwner(user, householdId, sessionMode, signedIn) {
  const next = JSON.stringify([householdId, user?.sub, user?.hid, sessionMode, signedIn]);
  if (next === publicOwner) return;
  publicOwner = next;
  scopedOwner = undefined;
  advance();
}

export function confirmScopedOwner(next) {
  if (next === scopedOwner) return;
  scopedOwner = next;
  advance();
}
