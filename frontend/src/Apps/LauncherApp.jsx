import { useLoadingRegion } from '../lib/ui/useLoadingRegion.js';
import { DataSlot } from '../lib/ui/DataSlot.jsx';
import { dataOutcome } from '../lib/ui/dataOutcome.js';
import { Skeleton, SkeletonText } from '../lib/ui/Skeleton.jsx';
import { HeldPage } from '../modules/Auth/heldRoute.jsx';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, VisuallyHidden } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconArrowRight } from '@tabler/icons-react';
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
import { HouseholdSummary, StationSetup } from './station/HouseholdSummary.jsx';
import { LaunchDirectory } from './station/LaunchDirectory.jsx';
import { screenLinks } from './station/screenLinks.js';
import { LauncherSettings, launcherTabs, useLauncherPreferences } from './station/LauncherSettings.jsx';
import './station/station.scss';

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

  return <Dashboard storageKey={storageKey} launcher={launcher}
    settings={settings} onLogin={() => setLogin(true)} />;
}

function LaunchDirectoryShape() {
  return <div className="station-launch-groups" aria-hidden="true">
    <div className="station-launch-group">
      <div className="station-launch-list">
        {Array.from({ length: 12 }, (_, index) => <div key={index} className="station-launch">
          <Skeleton width="1.5em" height="1.5em" />
          <span><SkeletonText width="60%" /><SkeletonText width="90%" /></span>
        </div>)}
      </div>
    </div>
  </div>;
}

function Dashboard({ storageKey, launcher, settings: { preferences, update, saved }, onLogin }) {
  const { data, error, reload, featuresOff } = useContext(PublicAuthContext);
  const { apps, sessionState, adminScope } = launcher;
  const guest = sessionState === 'signed-out';
  const location = useLocation();
  const navigate = useNavigate();
  const [visit, setVisit] = useState({ owner: storageKey, start: preferences.start });
  const settingsButton = useRef(null);
  const [settings, setSettings] = useState(false);
  // Reset personal UI on a new owner without replacing the chrome or session clock.
  if (visit.owner !== storageKey) {
    setVisit({ owner: storageKey, start: preferences.start });
    setSettings(false);
  }
  const stations = screenLinks(featuresOff);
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
  const current = tabs.find(tab => tab.id === active) ?? tabs.find(tab => tab.id === visit.start);
  const mainRef = useRef(null);
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [current.id]);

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
  const trial = current.id === 'web' && stations.find(link => link.id === 'screen');
  const trialLink = trial && <Link className="station-trial" to={trial.href} state={{ stationTrial: true }}>
    {trial.description}<IconArrowRight aria-hidden="true" size={16} />
  </Link>;
  const householdScope = current.id === 'web' && adminScope;
  const checking = sessionState === 'loading';
  const action = <Button key="settings" disabled={checking} ref={settingsButton}
    variant="subtle" className="launcher-settings-button"
    aria-label="Launcher settings" title="Launcher settings" onClick={() => setSettings(true)}>
    <IconAdjustmentsHorizontal size={20} aria-hidden="true" />
    <span className="launcher-settings-label">Launcher settings</span>
  </Button>;
  const healthy = guest || sessionState === 'signed-in';
  const linkState = dataOutcome({ data: healthy ? links : null, loading: checking, error: !healthy && !checking });
  // A successful recheck may restore the Fleet tab and remove the links slot.
  const linkTiming = useLoadingRegion('Dashboard', 'links', linkState);
  const directory = links.length ? <LaunchDirectory links={links} preferences={preferences} /> : null;
  const householdName = sessionState === 'signed-in' && data.householdName !== 'Default Household' && data.householdName;
  const stationStatus = healthy ? <VisuallyHidden role="status">Station reachable</VisuallyHidden>
    : <div className="station-status">
      <span role={checking ? 'status' : 'alert'}>{checking ? 'Checking station…'
        : error ? 'Couldn’t reach the station.' : sessionState === 'denied'
          ? 'Access denied.' : 'Couldn’t check your session.'}</span>
      {!checking && <Button variant="subtle" onClick={() => reload()}>Retry</Button>}
    </div>;
  return <AppChrome app="Station" appearance headerActions={action} mainRef={mainRef}
    tabs={tabs} activeTab={current.id} onTabChange={setActive}>
    <div className="station-directory">
      {current.id === 'fleet' ? <DeviceFleet stationStatus={stationStatus} key={adminScope}
        adminScope={adminScope} featuresOff={featuresOff} status={state?.fleetStatus}
        onStatusChange={status => setActive('fleet', status)} /> :
        <HouseholdSummary adminScope={householdScope} featuresOff={featuresOff} householdName={householdName}>
          <section key={'links:' + storageKey} aria-labelledby="station-title"
            className={current.id === 'station' ? 'station-local' : undefined}>
            <div className="station-heading">
              <VisuallyHidden component="h2" id="station-title">{current.label}</VisuallyHidden>
              {stationStatus}
              {current.id === 'station' && <span>Opens on this device</span>}
              {adminScope && current.id === 'station' && !featuresOff.some(feature =>
                feature.admin?.some(path => isUnder('/admin/household/setup', path))) && <StationSetup key={adminScope} />}
              {guest && <Button onClick={onLogin}>Sign in</Button>}
              {guest && trialLink}
              {!householdScope && householdName && <span className="station-household-name">{householdName}</span>}
            </div>
            <DataSlot componentId="Dashboard" regionId="links" name="apps" className="station-links"
              timing={linkTiming} outcome={linkState} placeholder={LaunchDirectoryShape} refused={directory ?? 'Apps unavailable'}
              empty={<p>No apps are available for this visit.</p>}>
              {directory}
            </DataSlot>
            {!guest && !checking && trialLink}
          </section>
        </HouseholdSummary>}
      <LauncherSettings open={settings} returnFocusRef={settingsButton} onClose={() => setSettings(false)}
        preferences={preferences} update={update} saved={saved} apps={apps} stations={stations} />
    </div>
  </AppChrome>;
}

export default function LauncherApp() {
  useDocumentTitle();
  const auth = useContext(PublicAuthContext);
  // SetupCheck retains the confirmed answer only on address changes. A fresh
  // token/cookie check drops it and must immediately clear the owner's data.
  const confirmed = useRef(null);
  useLayoutEffect(() => {
    if (!auth.pending || !auth.data) confirmed.current = auth.data && !auth.pending ? auth : null;
  }, [auth]);
  const holding = auth.pending && auth.data && auth.data === confirmed.current?.data
    && auth.owner === confirmed.current?.owner;
  return <AppThemeProvider pack="launcher" scopeId="station-theme">
    <DismissStackProvider>
      <HeldPage>
        <PublicAuthContext.Provider value={holding ? confirmed.current : auth}>
          <StationLauncherProvider><Directory /></StationLauncherProvider>
        </PublicAuthContext.Provider>
      </HeldPage>
    </DismissStackProvider>
  </AppThemeProvider>;
}
