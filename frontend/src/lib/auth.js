// frontend/src/lib/auth.js
import { subscribeToStorageKey } from './browserPreference.js';
import { changeResourceSession, confirmPublicOwner } from './resourceSession.js';

const TOKEN_KEY = 'ds_token';
const tokenListeners = new Set();

export function subscribeToken(listener) {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

function storedToken() {
  try { return getToken(); } catch { return null; }
}

// Listen even between mounts. An outstanding prefetch can outlive every view.
let lastToken = storedToken();
subscribeToStorageKey(TOKEN_KEY, notifySessionChange);

// A cookie-only sign-in also changes who the next same-origin request is for.
export function notifySessionChange() {
  const token = storedToken();
  if (token !== lastToken) {
    lastToken = token;
    changeResourceSession();
  }
  for (const listener of tokenListeners) listener();
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
  notifySessionChange();
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  notifySessionChange();
}

// Who the server says this page is, when the sign-in is only a cookie: an owned
// device (its phone app signs it in) never typed a password, so it has no token.
let sessionUser = null;
export function setSessionUser(user, householdId, sessionMode, signedIn) {
  sessionUser = user && typeof user.sub === 'string' ? user : null;
  confirmPublicOwner(sessionUser, householdId, sessionMode, signedIn);
}

export function getUser() {
  try {
    const token = getToken();
    if (!token) return sessionUser;
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload;
  } catch {
    return null;
  }
}

export function getUserApps(roleDefinitions = {}) {
  const user = getUser();
  if (!user) return [];
  const apps = new Set();
  for (const role of user.roles || []) {
    const def = roleDefinitions[role];
    if (!def) continue;
    for (const app of def.apps || []) {
      apps.add(app);
    }
  }
  return [...apps];
}

export function hasApp(appName, roleDefinitions = {}) {
  const apps = getUserApps(roleDefinitions);
  return apps.includes('*') || apps.includes(appName);
}
