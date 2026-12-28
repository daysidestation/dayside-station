import { mergeRows } from '../../../../../shared/registration/generated/legacy.mjs';
import { launcherRows, matchWebApp } from '../../../composition/generated/directory.mjs';
import { createContext, createElement, useContext } from 'react';
import {
  IconAdjustmentsHorizontal, IconBooks, IconBuildingBank, IconCar, IconChecklist,
  IconHeart, IconHome, IconLayoutGrid, IconMovie, IconNotes, IconPlayerPlay, IconRss,
} from '@tabler/icons-react';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey, useAccessSession } from '../../../modules/Auth/useAccessSession.js';
import { isUnder } from '../../../modules/Features/FeatureOff.jsx';

// One default address per BrowserAppViewport app, omitting redirects and utilities.
// The screen app registry describes a separate set of embedded experiences.
const apps = mergeRows([
  { order: 0, id: 'home', label: 'Home', href: '/home', description: 'See what’s happening today.', icon: IconHome },
  { order: 1, id: 'admin', label: 'Admin', href: '/admin', description: 'Manage household settings.', icon: IconAdjustmentsHorizontal },
  { order: 2, id: 'auto', label: 'Auto', href: '/auto', description: 'Review vehicle activity.', icon: IconCar },
  { order: 4, id: 'feed', label: 'Feed', href: '/feed', description: 'Catch up on recent updates.', icon: IconRss },
  { order: 5, id: 'finance', label: 'Finance', href: '/finances', description: 'Review balances and transactions.', icon: IconBuildingBank },
  { order: 6, id: 'health', label: 'Health', href: '/health', description: 'Track your health and workouts.', icon: IconHeart },
  { order: 7, id: 'life', label: 'Life', href: '/life', description: 'Plan tasks and routines.', icon: IconChecklist },
  { order: 8, id: 'media', label: 'Media', href: '/media', description: 'Browse and play your media.', icon: IconPlayerPlay },
  { order: 9, id: 'notes', label: 'Notes', href: '/notes', description: 'Write and organize notes.', icon: IconNotes },
  { order: 10, id: 'showrunner', label: 'Showtime', href: '/showtime', description: 'Select a show to watch.', icon: IconMovie },
  { order: 11, id: 'study', label: 'Study', href: '/study', description: 'Read or listen to your next lesson.', icon: IconBooks },
], launcherRows, app => app.id, app => app.order).map(({order, ...app}) => app);

const station = { id: 'station', label: 'Station', href: '/', icon: IconLayoutGrid };
const destinations = [station, ...apps];

export function launcherLabelForPath(pathname) {
  return matchWebApp(pathname)?.label ?? destinations.find(({ href }) => isUnder(pathname, href))?.label;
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

  // AuthGate controls only these three apps. Phone services check sign-in on demand.
  function available({ id, href }) {
    if (featuresOff.some(feature => feature.pages?.some(page => isUnder(href, page)))) return false;
    if (!['admin', 'auto', 'finance'].includes(id)) return true;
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
    sessionState,
  };
}
