import { useSyncExternalStore } from 'react';
import { resourceSession } from '../../../lib/resourceSession.js';
import { getToken, subscribeToken } from '../../../lib/auth.js';

// Even a token with no readable claims gets an opaque in-memory key.
let previousToken = null;
let revision = 0;

function tokenKey() {
  let token;
  try { token = getToken(); } catch { token = null; }
  if (token !== previousToken) {
    previousToken = token;
    revision++;
  }
  return token ? 'session-' + revision : 'anonymous';
}

// The outer boundary only handles storage changes. AuthGate already remounts
// the admitted tree on public or scoped changes, after the check completes.
export function useAdminTokenKey() {
  return useSyncExternalStore(subscribeToken, tokenKey, () => 'anonymous');
}

export function getAdminSessionKey() {
  const session = resourceSession();
  return session ? tokenKey() + ':' + session : tokenKey();
}

/** Reactive session identity for Admin views that retain client-side state. */
export function useAdminSessionKey() {
  return useSyncExternalStore(subscribeToken, getAdminSessionKey, () => 'anonymous');
}
