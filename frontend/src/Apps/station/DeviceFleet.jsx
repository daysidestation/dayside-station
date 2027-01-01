import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, UnstyledButton, VisuallyHidden } from '@mantine/core';
import {
  IconArrowDown, IconArrowUpRight, IconChevronRight, IconCpu, IconDeviceDesktop, IconDeviceMobile,
  IconDeviceSpeaker, IconDeviceTablet, IconDeviceTv, IconDevices, IconRefresh, IconSearch,
} from '@tabler/icons-react';
import { DataSlot } from '../../lib/ui/DataSlot.jsx';
import { SkeletonText } from '../../lib/ui/Skeleton.jsx';
import { denied, stationRead } from './stationRead.js';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';
import { fleetRows, statusLabels } from './fleetRows.js';
import { ScreenLayouts, screensPath } from './ScreenLayouts.jsx';
import { ServerStats } from './ServerStats.jsx';

const groups = {
  screen: { label: 'Displays', icon: IconDeviceDesktop },
  speaker: { label: 'Speakers', icon: IconDeviceSpeaker },
  board: { label: 'Boards', icon: IconCpu },
  other: { label: 'Other devices', icon: IconDevices },
};
const displayIcons = { phone: IconDeviceMobile, 'android-tablet': IconDeviceTablet, 'shield-tv': IconDeviceTv };
const filters = ['all', 'not-heard', 'unknown'];
const devicesPath = '/admin/household/devices';

function lastContact(seen, now) {
  const minutes = Math.floor((now - seen) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago';
  return new Date(seen).toLocaleDateString();
}

function DeviceRow({ row, now }) {
  const Icon = displayIcons[row.type] ?? groups[row.kind].icon;
  const label = statusLabels[row.status];
  const seen = Date.parse(row.lastSeenAt);
  return <Link className="station-device" to={devicesPath + '?device=' + encodeURIComponent(row.id)}>
    <span className="station-device-name">
      <Icon aria-hidden="true" size={28} />
      <span><strong>{row.name}</strong>{!!row.screenNames.length && <small>{row.screenNames.join(' · ')}</small>}</span>
    </span>
    <span data-status={row.status}>{label}
      {row.detail && row.detail.toLowerCase() !== label.toLowerCase() && <small>{row.detail}</small>}
    </span>
    <span>{row.activity && <><b>Activity </b>{row.activity}</>}</span>
    <span>{Number.isFinite(seen) && <>
      <b>Last contact </b>
      <time dateTime={row.lastSeenAt} title={new Date(seen).toLocaleString()}>{lastContact(seen, now)}</time>
    </>}</span>
    <IconChevronRight aria-hidden="true" size={18} />
  </Link>;
}

function Inventory({ devices, query, status, clear }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const rows = fleetRows(devices, { query, status });
  if (!rows.length) return <p role="status">No matching devices. <Button variant="subtle" onClick={clear}>Clear filters</Button></p>;
  return Object.entries(groups).map(([kind, { label }]) => {
    const devicesOfKind = rows.filter(row => row.kind === kind);
    return devicesOfKind.length > 0 && <div key={kind} className="station-device-group">
      <h3>{label}<span aria-hidden="true">{devicesOfKind.length}</span></h3>
      <div className="station-fleet-list">
        <div className="station-columns" aria-hidden="true">
          <span>Device</span><span>Connection</span><span>Activity</span><span>Last contact</span>
        </div>
        {devicesOfKind.map(row => <DeviceRow key={row.id} row={row} now={now} />)}
      </div>
    </div>;
  });
}

function DeviceInventoryShape() {
  return <div className="station-device-group" aria-hidden="true">
    <h3><SkeletonText width="8ch" /></h3>
    <div className="station-fleet-list">
      <div className="station-columns">{[0, 1, 2, 3].map(i => <SkeletonText key={i} width="65%" />)}</div>
      {[0, 1, 2].map(i => <div key={i} className="station-device">
        <span className="station-device-name"><SkeletonText width="75%" /></span>
        <span><SkeletonText width="60%" /></span>
        <span><SkeletonText width="55%" /></span>
        <span><SkeletonText width="70%" /></span>
      </div>)}
    </div>
  </div>;
}

export function DeviceFleet({ adminScope, featuresOff = [], stationStatus, status = 'all', onStatusChange }) {
  const [query, setQuery] = useState('');
  const layoutsHeading = useRef(null);
  // LauncherApp mounts this reader only on the authorized Fleet tab, keyed to adminScope.
  const { data, loading, error, reload } = useApiResource('/api/v1/fleet/devices', {
    dedupe: false, clearDataOnError: denied,
  });
  const devices = data?.devices;
  // Retry clears the error immediately. Only a valid inventory restores the dependent reads.
  const hasInventory = !denied(error) && Array.isArray(devices);
  const failed = !loading && !hasInventory;
  const allowLayouts = !featuresOff.some(feature =>
    feature.admin?.some(path => isUnder(screensPath, path)));
  const canReadLayouts = hasInventory && allowLayouts;
  const layouts = useApiResource('/api/v1/screens', {
    enabled: canReadLayouts, dedupe: false, clearDataOnError: denied, resetOnDisable: true, retryTransient: false,
  });
  const showLayouts = canReadLayouts && !denied(layouts.error);

  function jumpToLayouts() {
    layoutsHeading.current.focus({ preventScroll: true });
    layoutsHeading.current.scrollIntoView({ block: 'start' });
  }

  return <>
    <section className="station-fleet" aria-labelledby="station-fleet">
      <VisuallyHidden component="h2" id="station-fleet">Device Fleet</VisuallyHidden>
      {stationStatus}
      {loading && !hasInventory && <VisuallyHidden role="status">Loading devices…</VisuallyHidden>}
      <div className="station-fleet-toolbar">
        <label className="station-search">
          <IconSearch aria-hidden="true" size={20} />
          <input disabled={!devices?.length} type="search" aria-label="Find a device" placeholder="Find a device" autoComplete="off"
            value={hasInventory ? query : ''} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="station-filters">
          {filters.map(value => <UnstyledButton key={value} disabled={!devices?.length} type="button" aria-pressed={value === status}
            onClick={() => onStatusChange(value)}>{statusLabels[value] ?? 'All'}</UnstyledButton>)}
        </div>
        <div className="station-fleet-actions">
          <UnstyledButton disabled={loading} aria-label={failed ? 'Retry' : 'Refresh devices'}
            onClick={() => { if (failed) setQuery(''); reload(); }}>
            <IconRefresh aria-hidden="true" size={20} />{failed ? 'Retry' : 'Refresh'}
          </UnstyledButton>
          <Link to={devicesPath}>Manage devices<IconArrowUpRight aria-hidden="true" size={18} /></Link>
        </div>
        {allowLayouts && (denied(layouts.error)
          ? <span className="station-layouts-jump" aria-hidden="true" inert="" />
          : <UnstyledButton disabled={!showLayouts} className="station-layouts-jump" onClick={jumpToLayouts}>
            Screen layouts<IconArrowDown aria-hidden="true" size={18} />
          </UnstyledButton>)}
      </div>
      <div className="station-fleet-inventories">
        <DataSlot className="station-devices" componentId="DeviceFleet" regionId="devices" name="devices"
          {...stationRead({ loading, error }, devices)} placeholder={DeviceInventoryShape}
          empty={<p>No devices registered.</p>}>
          <Inventory devices={devices} query={query} status={status}
            clear={() => { setQuery(''); onStatusChange('all'); }} />
        </DataSlot>
        {canReadLayouts && <ScreenLayouts resource={layouts} headingRef={layoutsHeading} />}
      </div>
    </section>
    {hasInventory && <ServerStats adminScope={adminScope} featuresOff={featuresOff} />}
  </>;
}
