import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Title } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconArrowRight, IconDeviceDesktop, IconStarFilled } from '@tabler/icons-react';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { subscribeToken } from '../lib/auth.js';
import { AppThemeProvider } from '../lib/ui/AppThemeProvider.jsx';
import { isUnder } from '../modules/Features/FeatureOff.jsx';
import { AppChrome } from '../lib/ui/AppChrome.jsx';
import { DismissStackProvider } from '../lib/ui/dismiss/DismissStackProvider.jsx';
import { StationLauncherProvider, useAppLauncher } from '../lib/ui/chrome/useAppLauncher.js';
import { PublicAuthContext } from '../modules/Auth/PublicAuthContext.jsx';
import LoginScreen from '../modules/Auth/LoginScreen.jsx';
import { DeviceFleet } from './station/DeviceFleet.jsx';
import { HouseholdSummary } from './station/HouseholdSummary.jsx';
import { screenLinks } from './station/screenLinks.js';
import { LauncherSettings, launcherTabs, useLauncherPreferences } from './station/LauncherSettings.jsx';
import './station/station.scss';

function LaunchGrid({ links, preferences }) {
  const { descriptions, favorites } = preferences;
  const order = new Map(favorites.map((href, index) => [href, index]));
  const rank = link => order.get(link.href) ?? order.size;
  return <div className="station-grid">
    <span hidden id="station-starred">Starred</span>
    {[...links].sort((a, b) => rank(a) - rank(b)).map(({ id, label, href, description, icon }) => {
      const Icon = icon || IconDeviceDesktop;
      const starred = order.has(href);
      const details = [starred && 'station-starred', descriptions && `task-${id}`].filter(Boolean).join(' ');
      return <Link key={id} to={href} state={id === 'screen' ? { stationTrial: true } : undefined}
        className="station-launch" aria-label={label} aria-describedby={details || undefined}>
        {typeof icon === 'string' ? <img src={icon} alt="" width="26" height="26" /> : <Icon size={26} stroke={1.7} aria-hidden="true" />}
        <span><strong>{label}{starred && <IconStarFilled size={15} aria-hidden="true" />}</strong>{descriptions && <span id={`task-${id}`}>{description}</span>}</span>
      </Link>;
    })}
  </div>;
}

function StationLogin({ onClose }) {
  const [submitting, setSubmitting] = useState(false);
  const auth = useContext(PublicAuthContext);
  // AuthFrame normally brands the form with the household name.
  const publicContext = { ...auth, data: auth.data && { ...auth.data, householdName: null } };
  function home(event) {
    event.preventDefault();
    if (!submitting) onClose();
  }
  return <AppChrome app="Station" appearance onHome={home}>
    <div className="station-login">
      <PublicAuthContext.Provider value={publicContext}>
        <LoginScreen onLogin={onClose} onCancel={onClose} onSubmittingChange={setSubmitting} />
      </PublicAuthContext.Provider>
    </div>
  </AppChrome>;
}

function Directory() {
  const { data, reload } = useContext(PublicAuthContext);
  // Both login methods notify subscribers. The scoped session already handles pageshow.
  useLayoutEffect(() => {
    const unsubscribe = subscribeToken(() => void reload());
    const restore = event => {
      if (event.persisted && data?.sessionMode !== 'scoped') void reload();
    };
    // Scoped cookies can change in another tab without a storage event.
    const resume = () => {
      if (document.visibilityState === 'visible' && data?.sessionMode === 'scoped') void reload();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', restore);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', restore);
      unsubscribe();
    };
  }, [data?.sessionMode, reload]);

  const [login, setLogin] = useState(false);
  const launcher = useAppLauncher('Station');
  const { sessionState, preferenceOwner } = launcher;
  const guest = sessionState === 'signed-out';
  const storageKey = preferenceOwner || (guest ? 'guest' : null);
  const settings = useLauncherPreferences(storageKey);
  if (login && (guest || sessionState === 'loading')) {
    return <AppThemeProvider pack="front"><StationLogin onClose={() => setLogin(false)} /></AppThemeProvider>;
  }
  if (login) setLogin(false);

  return <Dashboard key={storageKey} storageKey={storageKey} launcher={launcher}
    settings={settings} onLogin={() => setLogin(true)} />;
}

function Dashboard({ storageKey, launcher, settings: { preferences, update, saved }, onLogin }) {
  const { data, error, reload, featuresOff } = useContext(PublicAuthContext);
  const { apps, sessionState, adminScope } = launcher;
  const guest = sessionState === 'signed-out';
  const location = useLocation();
  const navigate = useNavigate();
  const [start] = useState(preferences.start);
  const settingsButton = useRef(null);
  const [settings, setSettings] = useState(false);
  const stations = screenLinks(featuresOff);
  const trial = stations.find(link => link.id === 'screen');
  const canViewFleet = adminScope && !featuresOff.some(feature =>
    feature.admin?.some(path => isUnder('/admin/household/devices', path)));
  const tabs = launcherTabs.filter(tab => tab.id !== 'fleet' || canViewFleet);
  // Reload keeps history state, but should open the configured start tab.
  const state = location.state;
  // Navigation timing describes the document even after Back from a reloaded app.
  const navigation = performance.getEntriesByType('navigation')[0];
  const reloaded = navigation?.type === 'reload' && new URL(navigation.name).pathname === location.pathname
    && state?.launcherDocument !== performance.timeOrigin;
  const active = !reloaded && state?.launcherOwner === storageKey ? state?.launcherTab : null;
  const current = tabs.find(tab => tab.id === active) ?? tabs.find(tab => tab.id === start);
  function setActive(launcherTab, fleetStatus) {
    navigate(location, {
      replace: true,
      state: { ...state, launcherTab, fleetStatus, launcherOwner: storageKey, launcherDocument: performance.timeOrigin },
    });
  }
  useLayoutEffect(() => {
    // Back should restore even a tab opened by preference, after Open first changes.
    if (storageKey && active !== current.id) {
      setActive(current.id);
    } else if (!storageKey && sessionState !== 'loading' && state?.launcherTab === 'fleet') {
      const { launcherTab, launcherDocument, launcherOwner, fleetStatus, ...rest } = state;
      navigate(location, { replace: true, state: rest });
    }
  }, [location, navigate, state, active, current.id, storageKey, sessionState]);
  const links = current.id === 'web' ? apps : stations;
  const action = <Button ref={settingsButton} variant="subtle" className="launcher-settings-button"
    aria-label="Launcher settings" title="Launcher settings" onClick={() => setSettings(true)}>
    <IconAdjustmentsHorizontal size={20} aria-hidden="true" />
    <span className="launcher-settings-label">Launcher settings</span>
  </Button>;
  const stationStatus = <div className="station-status">
    {sessionState === 'loading' ? 'Checking station…' : guest ? <>
      <span>Station reachable</span>
      <Button className="station-sign-in" onClick={onLogin}>Sign in</Button>
    </> : sessionState === 'signed-in' ? <>
      {data.householdName && data.householdName !== 'Default Household' && <strong>{data.householdName}</strong>}
      <span>Station reachable</span>
    </> : <>
      {error ? 'Couldn’t reach the station.' : sessionState === 'denied'
        ? 'Access denied.' : 'Couldn’t check your session.'}
      <Button variant="subtle" onClick={() => reload()}>Retry</Button>
    </>}
  </div>;
  return <AppChrome app="Station" appearance headerActions={action}
    tabs={tabs} activeTab={current.id} onTabChange={setActive}>
    <div className="station-directory">
      {current.id === 'fleet' ? <DeviceFleet stationStatus={stationStatus} key={adminScope}
        adminScope={adminScope} featuresOff={featuresOff} status={state?.fleetStatus}
        onStatusChange={status => setActive('fleet', status)} /> : <>
        <section aria-labelledby="station-title" className={current.id === 'station' ? 'station-local' : undefined}>
          <div className="station-heading">
            <Title order={2} id="station-title">{current.label}</Title>
            {current.id === 'station' && <span>Opens on this device</span>}
            {stationStatus}
            {guest && <span>Explore the apps or try a screen in this browser.</span>}
            {current.id === 'web' && trial && <Link className="station-trial" to={trial.href} state={{ stationTrial: true }}>
              {trial.description}<IconArrowRight aria-hidden="true" size={16} />
            </Link>}
          </div>
          {links.length ? <LaunchGrid links={links} preferences={preferences} />
            : <p>No apps are available for this visit.</p>}
        </section>
        {current.id === 'web' && <HouseholdSummary adminScope={adminScope} featuresOff={featuresOff} />}
      </>}
      <LauncherSettings open={settings} returnFocusRef={settingsButton} onClose={() => setSettings(false)}
        preferences={preferences} update={update} saved={saved} apps={apps} stations={stations} />
    </div>
  </AppChrome>;
}

export default function LauncherApp() {
  useDocumentTitle();
  return <AppThemeProvider pack="launcher" scopeId="station-theme">
    <DismissStackProvider>
      <StationLauncherProvider><Directory /></StationLauncherProvider>
    </DismissStackProvider>
  </AppThemeProvider>;
}
