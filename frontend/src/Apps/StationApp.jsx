import { useContext } from 'react';
import { Link } from 'react-router-dom';
import { Button, Title } from '@mantine/core';
import { IconArrowRight, IconDeviceDesktop } from '@tabler/icons-react';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { AppThemeProvider } from '../lib/ui/AppThemeProvider.jsx';
import { useCompactViewport } from '../lib/ui/useCompactViewport.js';
import { AppChrome } from '../lib/ui/AppChrome.jsx';
import { DismissStackProvider } from '../lib/ui/dismiss/DismissStackProvider.jsx';
import { StationLauncherProvider, useAppLauncher } from '../lib/ui/chrome/useAppLauncher.js';
import { PublicAuthContext } from '../modules/Auth/PublicAuthContext.jsx';
import { isUnder } from '../modules/Features/FeatureOff.jsx';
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

function Directory() {
  const { data, pending, error, reload, featuresOff } = useContext(PublicAuthContext);
  const { apps, signedOut, adminScope } = useAppLauncher('Station');
  const compact = useCompactViewport();
  const screens = screenLinks(featuresOff);
  const trial = screens.find(link => link.id === 'screen');
  const experiences = screens.filter(link => link !== trial);
  const openScreen = trial && <Link to={trial.href} state={{ stationTrial: true }}>{trial.description}<IconArrowRight aria-hidden="true" size={18} /></Link>;
  const signIn = signedOut && !featuresOff.some(feature => feature.pages?.some(page => isUnder('/admin', page)));

  return <AppChrome app="Station" appearance>
    <div className="station-directory">
      <div className="station-status">
        {pending ? 'Checking station…' : error ? <>
          Couldn’t reach the station. <Button variant="subtle" onClick={() => reload()}>Retry</Button>
        </> : data && <>
          {data.householdName && <strong>{data.householdName}</strong>}
          <span>Station reachable</span>
        </>}
        {signIn && <Link to="/admin">Sign in</Link>}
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

export default function StationApp() {
  useDocumentTitle();
  return <AppThemeProvider pack="front" scopeId="station-theme">
    <DismissStackProvider>
      <StationLauncherProvider><Directory /></StationLauncherProvider>
    </DismissStackProvider>
  </AppThemeProvider>;
}
