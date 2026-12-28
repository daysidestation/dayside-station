import { useContext, useLayoutEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Title } from '@mantine/core';
import { IconArrowRight, IconDeviceDesktop } from '@tabler/icons-react';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { subscribeToken } from '../lib/auth.js';
import { AppThemeProvider } from '../lib/ui/AppThemeProvider.jsx';
import { useCompactViewport } from '../lib/ui/useCompactViewport.js';
import { AppChrome } from '../lib/ui/AppChrome.jsx';
import { DismissStackProvider } from '../lib/ui/dismiss/DismissStackProvider.jsx';
import { StationLauncherProvider, useAppLauncher } from '../lib/ui/chrome/useAppLauncher.js';
import { PublicAuthContext } from '../modules/Auth/PublicAuthContext.jsx';
import LoginScreen from '../modules/Auth/LoginScreen.jsx';
import { ServerStats } from './station/ServerStats.jsx';
import { HouseholdSummary } from './station/HouseholdSummary.jsx';
import { screenLinks } from './station/screenLinks.js';
import './station/station.scss';

function LaunchGrid({ links }) {
  return <div className="station-grid">
    {links.map(({ id, label, href, description, icon }) => {
      const Icon = icon || IconDeviceDesktop;
      return <Link key={id} to={href} className="station-launch" aria-label={label} aria-describedby={`task-${id}`}>
        {typeof icon === 'string' ? <img src={icon} alt="" width="26" height="26" /> : <Icon size={26} stroke={1.7} aria-hidden="true" />}
        <span><strong>{label}</strong><span id={`task-${id}`}>{description}</span></span>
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
  const { data, error, reload, featuresOff } = useContext(PublicAuthContext);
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
  const { apps, sessionState, adminScope } = useAppLauncher('Station');
  const compact = useCompactViewport();
  const screens = screenLinks(featuresOff);
  const trial = screens.find(link => link.id === 'screen');
  const experiences = screens.filter(link => link !== trial);
  const openScreen = trial && <Link to={trial.href} state={{ stationTrial: true }}>{trial.description}<IconArrowRight aria-hidden="true" size={18} /></Link>;
  const guest = sessionState === 'signed-out';
  if (login && (guest || sessionState === 'loading')) {
    return <StationLogin onClose={() => setLogin(false)} />;
  }
  if (login) setLogin(false);

  return <AppChrome app="Station" appearance>
    <div className="station-directory">
      <div className="station-status">
        {sessionState === 'loading' ? 'Checking station…' : guest ? <>
          <strong>Explore the apps or try a screen in this browser.</strong>
          <span>Station reachable</span>
          <Button className="station-sign-in" onClick={() => setLogin(true)}>Sign in</Button>
        </> : sessionState === 'signed-in' ? <>
          {data.householdName && <strong>{data.householdName}</strong>}
          <span>Station reachable</span>
        </> : <>
          {error ? 'Couldn’t reach the station.' : sessionState === 'denied'
            ? 'Access denied.' : 'Couldn’t check your session.'}
          <Button variant="subtle" onClick={() => reload()}>Retry</Button>
        </>}
      </div>
      {compact && trial && <div className="station-screens station-trial">{openScreen}</div>}
      <section>
        <Title order={2}>Web Apps</Title>
        {apps.length ? <LaunchGrid links={apps} /> : <p>No web apps are available for this visit.</p>}
      </section>
      <section>
        <div className="station-screens">
          <Title order={2}>Screen Apps</Title>
          {!compact && openScreen}
        </div>
        {experiences.length ? <LaunchGrid links={experiences} /> : <p>{trial
          ? 'Use this browser as a screen without a TV.'
          : 'No screen apps are enabled.'}</p>}
      </section>
      <HouseholdSummary adminScope={adminScope} featuresOff={featuresOff} />
      <ServerStats adminScope={adminScope} featuresOff={featuresOff} />
    </div>
  </AppChrome>;
}

export default function LauncherApp() {
  useDocumentTitle();
  return <AppThemeProvider pack="front" scopeId="station-theme">
    <DismissStackProvider>
      <StationLauncherProvider><Directory /></StationLauncherProvider>
    </DismissStackProvider>
  </AppThemeProvider>;
}
