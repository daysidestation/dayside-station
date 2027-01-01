import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionIcon, Anchor, Button } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { LoadingState } from '../../../lib/ui/states.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { StationMonitor } from './StationMonitor.jsx';
import { DeviceScreens } from './DeviceScreens.jsx';
import { facts, when } from './devicesModel.js';
import { progressLine } from '../../../lib/deviceActivity/activityLine.js';

const EVENTS = 8;

/** One device: what it says about itself, what can be done to it from here, and its latest events. */
export function DevicePanel({ device, names, now, hasConsole, inHousehold, onClose, onChanged }) {
  const [events, setEvents] = useState(null);
  const heading = useRef(null);
  const { id } = device;
  const station = device.sources.find(source => source === id + ':screen');
  const sources = device.sources.filter(source => source !== station).join(' ');

  const read = useCallback(async (isCurrent, signal) => {
    setEvents(null);
    const answers = await Promise.allSettled(sources.split(' ').filter(Boolean)
      .map(source => DaysideAPI(`/api/v1/fleet/${encodeURIComponent(source)}`, {}, 'GET', { signal })));
    if (!isCurrent()) return;
    const logs = answers.map(answer => answer.value?.logs).filter(log => log?.available);
    setEvents(logs.flatMap(log => log.events).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, EVENTS));
  }, [sources]);
  const { reload } = useRefreshableRead(read);
  useEffect(() => { reload(); }, [reload]);
  // On a phone the panel takes the list's place, so the reader starts at its name.
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [id]);

  return (
    <aside className="devices__panel" aria-label={device.name}>
      <header>
        <h2 ref={heading} tabIndex={-1}>{device.name}</h2>
        <ActionIcon variant="subtle" color="gray" size={44} aria-label="Close" onClick={onClose}><IconX size={20} /></ActionIcon>
      </header>
      {device.now && <p className="devices__panel-now">{device.now.title}<small>{progressLine(device.now.progress)}</small></p>}
      {(hasConsole || inHousehold) && (
        <div className="devices__actions">
          {hasConsole && <Button component={Link} to={`/admin/household/devices/${encodeURIComponent(id)}/console`}>Open console</Button>}
          {inHousehold && <Anchor component={Link} to={`/admin/household/devices/${encodeURIComponent(id)}`}>Settings</Anchor>}
        </div>
      )}
      {device.screens?.length > 0 && <DeviceScreens key={id} screens={device.screens} onChanged={onChanged} />}
      <dl>{facts(device, names, now).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {station && <StationMonitor key={id} deviceId={id} source={station} />}
      {sources && (events === null || events.length > 0) && (
        <section aria-label="Latest events">
          <h3>Latest events</h3>
          {events === null ? <LoadingState componentId="DevicePanel" regionId="list" placeholder={DevicePanelListShape} label="events" /> : (
            <ol>{events.map((event, index) => (
              <li key={`${event.at}-${index}`} data-level={event.level}><span>{event.event}</span><small>{event.at ? when(event.at, now).replace(/^at /, '') : ''}</small></li>
            ))}</ol>
          )}
        </section>
      )}
    </aside>
  );
}

function DevicePanelListShape() {
  return <ListShape count={5} trailing />;
}
