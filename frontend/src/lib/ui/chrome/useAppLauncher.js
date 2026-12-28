import { createContext, createElement, useContext } from 'react';
import {
  IconAdjustmentsHorizontal, IconBooks, IconBuildingBank, IconCar, IconChecklist,
  IconHeart, IconHome, IconLayoutGrid, IconMovie, IconNotes, IconPlayerPlay, IconRss,
} from '@tabler/icons-react';
import { getUser } from '../../auth.js';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey, useAccessSession } from '../../../modules/Auth/useAccessSession.js';
import { isUnder } from '../../../modules/Features/FeatureOff.jsx';

// One default address per BrowserAppViewport app, omitting redirects and utilities.
// The screen app registry describes a separate set of embedded experiences.
const apps = [
  { id: 'home', label: 'Home', href: '/home', description: 'See what’s happening today.', icon: IconHome },
  { id: 'admin', label: 'Admin', href: '/admin', description: 'Manage household settings.', icon: IconAdjustmentsHorizontal },
  { id: 'auto', label: 'Auto', href: '/auto', description: 'Review vehicle activity.', icon: IconCar },
  { id: 'feed', label: 'Feed', href: '/feed', description: 'Catch up on recent updates.', icon: IconRss },
  { id: 'finance', label: 'Finance', href: '/finances', description: 'Review balances and transactions.', icon: IconBuildingBank },
  { id: 'health', label: 'Health', href: '/health', description: 'Track your health and workouts.', icon: IconHeart },
  { id: 'life', label: 'Life', href: '/life', description: 'Plan tasks and routines.', icon: IconChecklist },
  { id: 'media', label: 'Media', href: '/media', description: 'Browse and play your media.', icon: IconPlayerPlay },
  { id: 'notes', label: 'Notes', href: '/notes', description: 'Write and organize notes.', icon: IconNotes },
  { id: 'showrunner', label: 'Showtime', href: '/showtime', description: 'Select a show to watch.', icon: IconMovie },
  { id: 'study', label: 'Study', href: '/study', description: 'Read or listen to your next lesson.', icon: IconBooks },
];

const station = { id: 'station', label: 'Station', href: '/', icon: IconLayoutGrid };
const StationLauncherContext = createContext(null);

export function StationLauncherProvider({ children }) {
  const launcher = useAppLauncher('Station');
  return createElement(StationLauncherContext.Provider, { value: launcher }, children);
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
  const current = [station, ...apps].find(({ id, label }) => label === app || id === app?.toLowerCase());

  // AuthGate controls only these three apps. Phone services check sign-in on demand.
  function available({ id, href }) {
    if (featuresOff.some(feature => feature.pages?.some(page => isUnder(href, page)))) return false;
    if (!['admin', 'auto', 'finance'].includes(id)) return true;
    if (!ready) return false;
    if (scoped) {
      const access = inherited ?? session;
      return householdId && access.householdId === householdId && access.apps?.includes(id)
        && !access.stepUpApps?.includes(id);
    }
    const access = data.browserAccess;
    if (access) return access.signedIn && access.apps?.includes(id === 'auto' ? 'admin' : id);
    return id !== 'admin' || ['localhost', '127.0.0.1'].includes(window.location.hostname) || getUser();
  }

  const access = inherited ?? session;
  const signedOut = Boolean(ready && (scoped
    ? access.state === 'signed-out'
    : data.browserAccess?.signedIn === false));

  let adminScope = null;
  if (ready && available(apps.find(entry => entry.id === 'admin'))) {
    if (scoped && access.state === 'signed-in' && access.accountId && access.personId && access.sessionId) {
      adminScope = scopedSessionKey(access);
    } else if (!scoped && data.browserAccess?.signedIn === true && typeof owner === 'string') {
      // PublicAuthContext serializes [householdId, user.sub, user.hid].
      try {
        const identity = JSON.parse(owner);
        if (Array.isArray(identity) && identity[1]) adminScope = owner;
      } catch {
        // An invalid owner cannot identify a private read.
      }
    }
  }

  const directory = apps.filter(available);
  return {
    home: current?.href ?? null,
    apps: directory,
    switcher: available(station) ? [station, ...directory] : directory,
    adminScope,
    signedOut,
  };
}
