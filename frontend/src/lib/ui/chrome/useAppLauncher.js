import { useContext } from 'react';
import {
  IconAdjustmentsHorizontal, IconBooks, IconBuildingBank, IconCar, IconChecklist,
  IconHeart, IconHome, IconMovie, IconNotes, IconPlayerPlay, IconRss,
} from '@tabler/icons-react';
import { getUser } from '../../auth.js';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext, useAccessSession } from '../../../modules/Auth/useAccessSession.js';
import { isUnder } from '../../../modules/Features/FeatureOff.jsx';

// One default address per BrowserAppViewport app, omitting redirects and utilities.
// The screen app registry describes a separate set of embedded experiences.
const apps = [
  { id: 'home', label: 'Home', href: '/home', icon: IconHome },
  { id: 'admin', label: 'Admin', href: '/admin', icon: IconAdjustmentsHorizontal },
  { id: 'auto', label: 'Auto', href: '/auto', icon: IconCar },
  { id: 'feed', label: 'Feed', href: '/feed', icon: IconRss },
  { id: 'finance', label: 'Finance', href: '/finances', icon: IconBuildingBank },
  { id: 'health', label: 'Health', href: '/health', icon: IconHeart },
  { id: 'life', label: 'Life', href: '/life', icon: IconChecklist },
  { id: 'media', label: 'Media', href: '/media', icon: IconPlayerPlay },
  { id: 'notes', label: 'Notes', href: '/notes', icon: IconNotes },
  { id: 'showrunner', label: 'Showtime', href: '/showtime', icon: IconMovie },
  { id: 'study', label: 'Study', href: '/study', icon: IconBooks },
];

export function useAppLauncher(app) {
  const { data, featuresOff = [], pending, error } = useContext(PublicAuthContext) ?? {};
  const admitted = useContext(AccessSessionContext);
  const scoped = data?.sessionMode === 'scoped';
  const ready = data && !pending && !error && !data.station;
  const householdId = ready && scoped ? data.householdId : null;
  const inherited = householdId && admitted?.householdId === householdId ? admitted : null;
  const session = useAccessSession(inherited ? null : householdId ?? null);
  const current = apps.find(({ id, label }) => label === app || id === app?.toLowerCase());

  // AuthGate controls only these three apps. Phone services check sign-in on demand.
  function available({ id, href }) {
    if (featuresOff.some(feature => feature.pages.some(page => isUnder(href, page)))) return false;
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

  return { home: current?.href ?? null, apps: apps.filter(entry => entry !== current && available(entry)) };
}
