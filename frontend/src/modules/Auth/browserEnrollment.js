import { clearToken, getToken, notifySessionChange } from '../../lib/auth.js';

export function readAccessSession(signal) {
  return fetch('/api/v1/auth/me', { signal, credentials: 'same-origin', cache: 'no-store' });
}

function storedBearer() {
  try { return getToken(); } catch { return null; }
}

function acceptCookieSession(bearer) {
  try {
    if (bearer && storedBearer() === bearer) return clearToken();
  } catch { /* The verified cookie does not use browser preference storage. */ }
  notifySessionChange();
}


export async function submitBrowserSession(path, credentials, householdId, { signal } = {}) {
  const response = await fetch(path, {
    method: 'POST',
    signal,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (!response.ok) {
    const body = response.status === 401 ? await response.json().catch(() => undefined) : undefined;
    signal?.throwIfAborted();
    throw Object.assign(new Error('The credentials were not accepted.'), { status: response.status, body });
  }

  const issued = response.headers.get('X-Dayside-Session-Id');
  const verified = await readAccessSession(signal).catch(() => null);
  signal?.throwIfAborted();
  const identity = verified?.ok ? await verified.json().catch(() => null) : null;
  signal?.throwIfAborted();
  if (verified?.status === 401 || (identity && issued && identity.sessionId !== issued)) {
    throw Object.assign(new Error('Your credentials were accepted. Allow this site to save cookies, then sign in.'), {
      code: 'cookie_missing',
    });
  }
  if (!issued || !identity || identity.householdId !== householdId || identity.sessionId !== issued) {
    throw Object.assign(new Error('The new browser session could not be checked. Try signing in again.'), {
      code: 'session_unavailable',
    });
  }
  acceptCookieSession(storedBearer());
  return identity;
}
