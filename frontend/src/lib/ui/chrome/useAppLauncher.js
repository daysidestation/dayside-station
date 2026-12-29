import { launcherRows, station, matchWebApp } from '../../../composition/generated/directory.mjs';
import { createContext, createElement, useContext } from 'react';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey, useAccessSession } from '../../../modules/Auth/useAccessSession.js';
import { isUnder } from '../../../modules/Features/FeatureOff.jsx';

// One default address per BrowserAppViewport app, omitting redirects and utilities.
// The screen app registry describes a separate set of embedded experiences.
const apps = launcherRows.map(({order, ...app}) => app);

const destinations = [station, ...apps];

export function launcherLabelForPath(pathname) {
  return matchWebApp(pathname)?.label;
}

const StationLauncherContext = createContext(null);

export function StationLauncherProvider({ children }) {
  const launcher = useAppLauncher('Station');
  return createElement(StationLauncherContext.Provider, { value: launcher }, children);
}

// PublicAuthContext serializes [householdId, user.sub, user.hid] from the server.
function legacySession(browserAccess, owner) {
  if (browserAccess?.signedIn === false) return { state: 'signed-out' };
  let identity;
  try {
    identity = owner && JSON.parse(owner);
  } catch {
    return { state: 'unavailable' };
  }
  const [household, user, origin] = Array.isArray(identity) ? identity : [];
  if (household && origin && household !== origin) return { state: 'unavailable' };
  const identified = typeof user === 'string' && user.trim().length > 0;
  if (!browserAccess) return { state: identified ? 'signed-in' : 'signed-out' };
  if (browserAccess.signedIn !== true || !Array.isArray(browserAccess.apps)) return { state: 'unavailable' };
  return { state: 'signed-in', apps: browserAccess.apps, adminScope: identified ? owner : null };
}

export function useAppLauncher(app) {
  const shared = useContext(StationLauncherContext);
  const { data, owner, featuresOff = [], pending, error } = useContext(PublicAuthContext) ?? {};
  const admitted = useContext(AccessSessionContext);
  const scoped = data?.sessionMode === 'scoped';
  const ready = data && !pending && !error && !data.station;
  const householdId = ready && scoped ? data.householdId : null;
  const inherited = householdId && admitted?.householdId === householdId ? admitted : null;
  const session = useAccessSession(shared || inherited ? null : householdId ?? null);
  if (shared) return shared;
  const current = destinations.find(({ id, label }) => label === app || id === app?.toLowerCase());

  const access = scoped ? inherited ?? session : legacySession(data?.browserAccess, owner);
  let sessionState = access.state;
  if (error || data?.station) sessionState = 'unavailable';
  else if (!ready) sessionState = 'loading';
  else if (scoped && !householdId) sessionState = 'unavailable';
  else if (scoped && access.state === 'signed-in') {
    const identified = access.householdId === householdId && access.accountId && access.personId && access.sessionId;
    if (!identified) sessionState = 'unavailable';
  }

  // AuthGate controls administrator and finance entries. Phone services check sign-in on demand.
  function available({ id, href }) {
    if (featuresOff.some(feature => feature.pages?.some(page => isUnder(href, page)))) return false;
    if (scoped && access.apps?.includes('instruct') && !access.apps.includes('admin')) {
      return id === 'instruct' && sessionState === 'signed-in' && !access.stepUpApps?.includes(id);
    }
    if (id === 'instruct' && !scoped) return false;
    if (!['admin', 'auto', 'finance', 'instruct'].includes(id)) return true;
    if (sessionState !== 'signed-in') return false;
    const grant = !scoped && id === 'auto' ? 'admin' : id;
    return access.apps?.includes(grant) && !access.stepUpApps?.includes(grant);
  }

  const directory = apps.filter(available);
  return {
    home: current?.href ?? null,
    apps: directory,
    switcher: available(station) ? [station, ...directory] : directory,
    adminScope: directory.some(app => app.id === 'admin')
      ? (scoped ? scopedSessionKey(access) : access.adminScope)
      : null,
    // Keep browser preferences across session renewals without persisting a session identifier.
    preferenceOwner: sessionState === 'signed-in'
      ? (scoped ? JSON.stringify([householdId, access.accountId, access.personId]) : owner)
      : null,
    sessionState,
  };
}
