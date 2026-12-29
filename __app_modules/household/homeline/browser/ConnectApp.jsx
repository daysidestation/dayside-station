import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, Group, Text, Title } from '@mantine/core';
import { IconArrowLeft, IconChevronRight, IconDeviceTv, IconVideo } from '@tabler/icons-react';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import { DismissStackProvider } from '@/lib/ui/dismiss/DismissStackProvider.jsx';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { CallPanel } from './CallApp.jsx';
import { deviceLabel } from './call/deviceLabel.js';
import { useCallDevices } from './call/useCallDevices.js';
import './ConnectApp.scss';

const callPath = device => '/connect/call/' + encodeURIComponent(device.id);

function Calls({ devices, loadDevices, missing }) {
  return <section className="connect-calls" aria-labelledby="connect-calls-title">
    <Group justify="space-between">
      <Title id="connect-calls-title" order={2}>Calls</Title>
      <Button component={Link} to="/connect/call" variant="subtle" leftSection={<IconVideo size={18} />}>
        Camera preview
      </Button>
    </Group>
    {devices.status === 'loading' && <Text role="status">Looking for screens…</Text>}
    {devices.status === 'failed' && <Group>
      <Text role="alert">Couldn’t load screens.</Text>
      <Button variant="default" onClick={loadDevices}>Retry</Button>
    </Group>}
    {missing && <Text role="alert">That screen isn’t available for calls.</Text>}
    {devices.status === 'ready' && (devices.items.length ? <>
      <Text size="sm">Choose a screen to preview your camera before calling.</Text>
      <ul>
        {devices.items.map(device => <li key={device.id}>
          <Link to={callPath(device)}>
            <IconDeviceTv aria-hidden="true" size={24} />
            <span>{deviceLabel(device)}
              {device.location && device.location !== deviceLabel(device) && <small>{device.location}</small>}
            </span>
            <IconChevronRight aria-hidden="true" size={18} />
          </Link>
        </li>)}
      </ul>
    </> : <Text>No screen in the house is set up to take a call.</Text>)}
  </section>;
}

export default function ConnectApp() {
  useDocumentTitle('Connect');
  const { pathname } = useLocation();
  const { dst } = useParams();
  const navigate = useNavigate();
  const directory = useCallDevices();
  const { devices } = directory;
  const destination = devices.items.find(device => device.id === dst);
  const home = pathname.replace(/\/+$/, '') === '/connect';
  const missing = !!dst && devices.status === 'ready' && !destination;
  const preview = !home && (!dst || destination);
  const back = <Button component={Link} to="/connect" variant="subtle" leftSection={<IconArrowLeft size={16} />}>Calls</Button>;

  return <AppThemeProvider pack="home" className="connect-app">
    <DismissStackProvider>
      <AppChrome app="Connect" width="compact" headerActions={!home && back}>
        {preview
          ? <CallPanel {...directory} destination={destination}
              onExit={() => navigate('/connect', { replace: true })}
              onDial={device => {
                if (!dst) navigate(callPath(device), { replace: true });
              }} />
          : <Calls {...directory} missing={missing} />}
      </AppChrome>
    </DismissStackProvider>
  </AppThemeProvider>;
}
