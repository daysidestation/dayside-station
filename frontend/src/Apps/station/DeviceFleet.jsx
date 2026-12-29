import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Title, UnstyledButton } from '@mantine/core';
import {
  IconCpu, IconDeviceDesktop, IconDevices, IconDeviceMobile, IconDeviceTablet, IconSpeakerphone,
} from '@tabler/icons-react';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import { fleetRows, statusLabels } from './fleetRows.js';
import { ServerStats } from './ServerStats.jsx';

const icons = { screen: IconDeviceDesktop, board: IconCpu, speaker: IconSpeakerphone, other: IconDevices };
const groups = { board: 'Boards', other: 'Other devices', screen: 'Screens', speaker: 'Speakers' };
const filters = ['all', 'not-heard', 'unknown'];
const devicesPath = '/admin/household/devices';

function DeviceRow({ row }) {
  const Icon = row.type === 'phone' ? IconDeviceMobile : row.type === 'android-tablet' ? IconDeviceTablet : icons[row.kind];
  const label = statusLabels[row.status];
  const seen = Date.parse(row.lastSeenAt);
  return <Link className="station-device" to={devicesPath + '?device=' + encodeURIComponent(row.id)}>
    <strong><Icon aria-hidden="true" size={20} />{row.name}</strong>
    <span data-status={row.status}>{label}
      {row.detail && row.detail.toLowerCase() !== label.toLowerCase() && <small>{row.detail}</small>}
    </span>
    <span>{row.activity && <><b>Activity </b>{row.activity}</>}</span>
    <span>{Number.isFinite(seen) && <>
      <b>Last contact </b>
      <time dateTime={row.lastSeenAt}>{new Date(seen).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
    </>}</span>
  </Link>;
}

function Inventory({ devices, status = 'all', onStatusChange }) {
  const [query, setQuery] = useState('');
  const rows = fleetRows(devices, { query, status });
  return <>
    <div className="station-filters">
      <input type="search" aria-label="Find a device" placeholder="Find a device" autoComplete="off"
        value={query} onChange={event => setQuery(event.target.value)} />
      {filters.map(value => <UnstyledButton key={value} type="button" aria-pressed={value === status}
        onClick={() => onStatusChange(value)}>{statusLabels[value] ?? 'All'}</UnstyledButton>)}
    </div>
    {!rows.length && <p role="status">No matching devices. <Button variant="subtle"
      onClick={() => { setQuery(''); onStatusChange('all'); }}>Clear filters</Button></p>}
    {Object.entries(groups).map(([kind, title]) => {
      const devicesOfKind = rows.filter(row => row.kind === kind);
      return devicesOfKind.length > 0 && <div key={kind} className="station-device-group">
        <div className="station-columns">
          <h3>{title}</h3><span>Connection</span><span>Activity</span><span>Last contact</span>
        </div>
        {devicesOfKind.map(row => <DeviceRow key={row.id} row={row} />)}
      </div>;
    })}
  </>;
}

export function DeviceFleet({ adminScope, featuresOff, stationStatus, status, onStatusChange }) {
  const { data, loading, error, reload } = useApiResource('/api/v1/fleet/devices', {
    dedupe: false, clearDataOnError: true,
  });
  const devices = data?.devices;
  const denied = [401, 403].includes(error?.status);
  return <>
    <section className="station-fleet" aria-labelledby="station-fleet">
      <div className="station-heading">
        <Title order={2} id="station-fleet">Device Fleet</Title>
        {stationStatus}
        <Button variant="subtle" disabled={loading} onClick={reload}>{error ? 'Retry' : 'Refresh devices'}</Button>
        <Link to={devicesPath}>Manage devices</Link>
      </div>
      {loading ? <p role="status">Loading devices…</p>
        : error || !Array.isArray(devices) ? <p role="alert">Couldn’t load devices.</p>
        : !devices.length ? <p>No devices registered.</p>
        : <Inventory devices={devices} status={status} onStatusChange={onStatusChange} />}
    </section>
    {!denied && <ServerStats adminScope={adminScope} featuresOff={featuresOff} />}
  </>;
}
