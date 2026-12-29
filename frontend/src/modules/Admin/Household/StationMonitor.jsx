import React, { useCallback, useEffect, useId, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { subscribeToken } from '../../../lib/auth.js';
import { activityTitle, joinParts } from '../../../../../shared/contracts/device-activity/title.mjs';
import { activityLine } from '../../../lib/deviceActivity/activityLine.js';
import { useDeviceSnapshot } from '../../../lib/deviceActivity/useDeviceSnapshot.js';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';

const time = at => at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';

function useStationEvents(source) {
  const [events, setEvents] = useState(null);
  const read = useCallback(async (current, signal) => {
    try {
      const { logs } = await DaysideAPI('/api/v1/fleet/' + encodeURIComponent(source) + '?q=station&hours=1', {}, 'GET', { signal });
      if (current()) setEvents(logs?.available ? logs.events : false);
    } catch {
      if (current()) setEvents(false);
    }
  }, [source]);
  const { reload, poll } = useRefreshableRead(read);
  useEffect(() => {
    reload();
    return subscribeToken(() => { setEvents(null); reload(); });
  }, [reload]);
  useVisibleRefresh({ intervalMs: 5000, reload, poll });
  return events;
}

function Readings({ deviceId, source }) {
  const { status, summary } = useDeviceSnapshot(deviceId);
  const events = useStationEvents(source);
  const last = events && events.find(e => e.event === 'station.health' && e.station);
  const health = last?.station;
  const inputs = events && events.filter(e => e.event === 'station.input' && e.station
    && !['received', 'mapped'].includes(e.station.phase)).slice(0, 8);
  return <>
    <h3>Activity</h3>
    {summary ? <>
      {summary.activities.length ? <ol>{summary.activities.map(entry => (
        <li key={entry.id}><span>{activityTitle(entry)}</span><small>{activityLine(entry, Date.now())}</small></li>
      ))}</ol> : <p>No visible activity</p>}
      <small>{joinParts(['Revision ' + summary.revision, time(summary.observedAt)])}</small>
    </> : <p>{{ denied: 'Activity access denied', unavailable: 'Activity unavailable', loading: 'Checking activity…' }[status]}</p>}
    {health && <>
      <h3>Last report · {time(last.at)}</h3>
      <dl>
        <div><dt>Station</dt><dd>{health.kind}</dd></div>
        {health.width && health.height && <div><dt>Display</dt><dd>{joinParts([
          health.width + ' × ' + health.height, health.orientation, health.dpr && health.dpr + '× density',
        ])}</dd></div>}
        <div><dt>Inputs</dt><dd>{joinParts([health.input?.split(',').join(', '), health.inputHealth])}</dd></div>
      </dl>
    </>}
    <h3>Recent input</h3>
    {events === null ? <p>Checking signals…</p> : !events ? <p>Station log store unavailable</p>
      : inputs.length ? <ol>{inputs.map(({ station, at }, index) => (
        <li key={at + '-' + index}>
          <span>{joinParts([station.deviceClass, station.action || station.phase])}
            <small>{joinParts([station.disposition, station.count && station.count + ' repeats',
              station.elapsedMs != null && station.elapsedMs + ' ms' || null])}</small>
          </span>
          <time dateTime={at}>{time(at)}</time>
        </li>
      ))}</ol> : <p>{health ? 'No input reported in the last hour.' : 'No reports in the last hour. Check Diagnostics in Settings.'}</p>}
  </>;
}

export function StationMonitor({ deviceId, source }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return <section className="devices__monitor">
    <UnstyledButton type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Chevron size={16} aria-hidden />Station monitor
    </UnstyledButton>
    <div hidden={!open} id={id}>{open && <Readings key={deviceId} deviceId={deviceId} source={source} />}</div>
  </section>;
}
