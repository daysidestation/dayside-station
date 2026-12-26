// frontend/src/lib/auth.js
import { subscribeToStorageKey } from './browserPreference.js';

const TOKEN_KEY = 'ds_token';
const tokenListeners = new Set();

export function subscribeToken(listener) {
  const stopStorage = subscribeToStorageKey(TOKEN_KEY, listener);
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
    stopStorage();
  };
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

// A cookie-only sign-in also changes who the next same-origin request is for.
export function notifySessionChange() {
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
export function setSessionUser(user) {
  sessionUser = user && typeof user.sub === 'string' ? user : null;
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
