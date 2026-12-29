import { Link } from 'react-router-dom';
import { Button, Title } from '@mantine/core';
import { IconCpu, IconDeviceDesktop, IconDevices, IconSpeakerphone } from '@tabler/icons-react';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import { kindOf } from '../../modules/Admin/Household/devicesModel.js';
import { ServerStats } from './ServerStats.jsx';

const icons = { screen: IconDeviceDesktop, board: IconCpu, speaker: IconSpeakerphone };
const devicesPath = '/admin/household/devices';

export function DeviceFleet({ adminScope, featuresOff, stationStatus }) {
  const { data, loading, error, reload } = useApiResource('/api/v1/fleet/devices', {
    dedupe: false, clearDataOnError: true,
  });
  const devices = data?.devices;
  return <>
    <section>
      <div className="station-heading">
        <Title order={2}>Device Fleet</Title>
        {stationStatus}
        <Button variant="subtle" disabled={loading} onClick={reload}>{error ? 'Retry' : 'Refresh devices'}</Button>
        <Link to={devicesPath}>Manage devices</Link>
      </div>
      {loading ? <p role="status">Loading devices…</p>
        : error || !Array.isArray(devices) ? <p role="alert">Couldn’t load devices.</p>
        : !devices.length ? <p>No devices registered.</p>
        : <div className="station-grid">
          {devices.map(device => {
            const Icon = icons[kindOf(device)] ?? IconDevices;
            const state = device.connection?.state;
            const status = state === 'connected' ? 'Connected' : state === 'not-heard' ? 'Not responding' : device.connection?.detail || 'Status unknown';
            return <Link key={device.id} className="station-launch" to={devicesPath + '?device=' + encodeURIComponent(device.id)}>
              <Icon aria-hidden="true" size={24} />
              <span><strong>{device.name || device.id}</strong><span>{device.now?.title || status}</span></span>
            </Link>;
          })}
        </div>}
    </section>
    <ServerStats adminScope={adminScope} featuresOff={featuresOff} />
  </>;
}
