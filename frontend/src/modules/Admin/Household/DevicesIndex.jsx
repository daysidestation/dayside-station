import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Anchor, TextInput, UnstyledButton } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { Link, useSearchParams } from 'react-router-dom';
import { EnforcementStatus } from '../../../../../__app_modules/household/supervision/browser/index.js';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';
import { createAppLogger, EmptyState, ErrorState, LoadingState } from '@/lib/ui';
import { useRetryRegion } from '../../../lib/ui/useRetryRegion.js';
import { runWithFeedback } from '../shared/feedback.js';
import { useAdminRoster } from '../shared/useAdminRoster.js';
import { StationEquipment } from './StationEquipment.jsx';
import { AddDevice } from './AddDevice.jsx';
import { DevicePanel } from './DevicePanel.jsx';
import { BreakRow, FoldedSection, LookRow, namesLine, PlayingRow, RestingList, UsedRow, UseMarks } from './DeviceRows.jsx';
import { boardsLine, counts, headline, sections, TABS } from './devicesModel.js';
import './DevicesIndex.scss';

const ROSTER = '/api/v1/admin/household/devices';
const POLL_MS = 15_000;
const logger = createAppLogger('admin').child('devices');

// A rejected code is guessing; every other kind is a burst of presses.
function breakLabel({ deviceId, lockedUntil, hold, kind }, names) {
  const until = hold ? 'for the rest of the day'
    : `until ${new Date(lockedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  return `${names[deviceId] ?? deviceId}: Break ${until} \u2014 ${kind === 'code-rejected' ? 'code-guessing' : 'button-mashing'}`;
}

/** Every device the registry knows, kept fresh while the page is visible. A failed refresh keeps the last answer. */
function useFleet() {
  const [fleet, setFleet] = useState({ data: null, error: null });
  const [loading, setLoading] = useState(true);
  const read = useCallback(async (isCurrent, signal) => {
    try {
      const data = await DaysideAPI('/api/v1/fleet/devices', {}, 'GET', { signal });
      if (isCurrent()) setFleet({ data, error: null });
    } catch (error) {
      if (!isCurrent()) return;
      logger.warn('fleet.read.failed', { error: error.message });
      setFleet(previous => ({ ...previous, error }));
    }
  }, []);
  const { reload, poll } = useRefreshableRead(read);
  // A read someone is waiting for. A poll changes nothing on screen until it answers.
  const load = useCallback(async () => {
    setLoading(true);
    setFleet(previous => ({ ...previous, error: null }));
    await reload();
    setLoading(false);
  }, [reload]);
  useEffect(() => { load(); }, [load]);
  useVisibleRefresh({ intervalMs: POLL_MS, reload, poll });
  return { ...fleet, loading, reload: load };
}

/** Timed Stop, what each device made of it, and the Breaks running now. */
function useStops() {
  const [breaks, setBreaks] = useState([]);
  const [status, setStatus] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const readBreaks = useCallback(async (isCurrent, signal) => {
    try {
      const answer = await DaysideAPI('/api/v1/admin/household/shutdown/cooldowns', {}, 'GET', signal ? { signal } : {});
      if (isCurrent()) setBreaks(Array.isArray(answer?.cooldowns) ? answer.cooldowns : []);
    } catch (error) {
      // Without an answer a running Break stays listed: an empty list would say there is none.
      if (isCurrent() && [401, 403].includes(error?.status)) setBreaks([]);
    }
  }, []);
  const read = useCallback(async (isCurrent, signal) => {
    setNowMs(Date.now());
    readBreaks(isCurrent, signal);
    try {
      const answer = await DaysideAPI('/api/v1/admin/household/shutdown/status', {}, 'GET', { signal });
      if (!isCurrent()) return;
      setStatus(answer);
      setNowMs(Date.now());
    } catch {
      if (isCurrent()) setStatus(null);
    }
  }, [readBreaks]);
  const { reload, poll } = useRefreshableRead(read);
  // Age the displayed acknowledgement even when an in-flight read skips this tick.
  const tick = useCallback(() => { setNowMs(Date.now()); return poll(); }, [poll]);
  useEffect(() => { if (document.visibilityState === 'visible') reload(); }, [reload]);
  useVisibleRefresh({ intervalMs: 2000, reload, poll: tick });
  return { breaks, status, nowMs, reload };
}

const Section = ({ title, aside, children }) => (
  <section className="devices__section">
    <div className={aside ? 'devices__section-head' : undefined}><h2>{title}</h2>{aside}</div>
    <ul>{children}</ul>
  </section>
);

export default function DevicesIndex() {
  const fleet = useFleet();
  const stops = useStops();
  const roster = useAdminRoster(ROSTER, { retryTransient: true });
  // A device added here changes the household's list, even when the page was left and reopened meanwhile.
  const knownRoster = useRef(null);
  const reloadFleet = fleet.reload;
  useEffect(() => {
    if (!roster.data) return;
    if (knownRoster.current && knownRoster.current !== roster.data) reloadFleet();
    knownRoster.current = roster.data;
  }, [roster.data, reloadFleet]);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(null);
  const [ending, setEnding] = useState(null);

  const { regionProps, retry } = useRetryRegion(fleet.reload, fleet.loading);
  const devices = useMemo(() => fleet.data && (fleet.data.devices ?? []), [fleet.data]);
  const now = Date.parse(fleet.data?.at) || stops.nowMs;
  const household = useMemo(() => new Map((roster.data?.devices ?? []).map(d => [d.id, d])), [roster.data]);
  const names = useMemo(() => Object.fromEntries([...household.values(), ...(devices ?? [])].map(d => [d.id, d.name ?? d.id])), [household, devices]);
  const shown = useMemo(() => (devices ? sections(devices, { now, tab, search }) : null), [devices, now, tab, search]);
  const everything = useMemo(() => (devices ? { ...sections(devices, { now }), counts: counts(devices) } : null), [devices, now]);
  const selected = params.get('device');
  const open = devices?.find(d => d.id === selected);
  const narrowed = tab !== 'all' || search.trim() !== '';

  const transport = async (device, action) => {
    setBusy(device.id);
    await runWithFeedback(
      () => DaysideAPI(`/api/v1/device/${encodeURIComponent(device.id)}/session/transport`, { action, commandId: crypto.randomUUID() }, 'POST'),
      { logger, eventName: 'transport', failureTitle: `Could not ${action} ${device.name}`, logContext: { device: device.id, action } },
    );
    setBusy(null);
    fleet.reload();
  };
  const endBreak = async deviceId => {
    setEnding(deviceId);
    try {
      await DaysideAPI(`/api/v1/admin/household/shutdown/cooldowns/${encodeURIComponent(deviceId)}/release`, {}, 'POST');
    } catch {
      // A 404 means it already ended; the refetch shows the truth either way.
    } finally {
      setEnding(null);
      stops.reload();
    }
  };

  const breaks = stops.breaks.map(held => (
    <BreakRow key={`break-${held.deviceId}`} held={held} label={breakLabel(held, names)} ending={ending === held.deviceId} onEnd={() => endBreak(held.deviceId)} />
  ));
  const looks = shown?.looks ?? [];
  const nothing = shown && Object.values(shown).every(rows => rows.length === 0);

  return (
    <div className="devices">
      <div className={`devices__body${open ? ' has-panel' : ''}`}>
        <div className="devices__list">
          <header className="devices__head">
            <div>
              <h1>Devices</h1>
              {everything && <p>{headline({ playing: everything.playing, looks: [...everything.looks, ...stops.breaks] })}</p>}
            </div>
            <nav className="devices__links" aria-label="Device tools">
              <Anchor component={Link} to="/admin/household/hardware-check">Hardware check</Anchor>
              <Anchor component={Link} to="/admin/household/nfc">NFC tags</Anchor>
              <Anchor component="button" type="button" onClick={() => setAdding(true)}>Add a device</Anchor>
            </nav>
          </header>

          {everything && (
            <div className="devices__tools">
              <div className="devices__tabs" role="group" aria-label="Kind of device">
                {TABS.map(({ id, label }) => (
                  <UnstyledButton key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}<span>{everything.counts[id]}</span></UnstyledButton>
                ))}
              </div>
              <TextInput className="devices__find" type="search" aria-label="Find a device" placeholder="Find a device" value={search}
                leftSection={<IconSearch size={16} aria-hidden="true" />} onChange={event => setSearch(event.currentTarget.value)} />
            </div>
          )}

          <section aria-label="Devices" {...regionProps}>
            {fleet.error && <ErrorState label="Devices" error={fleet.error} onRetry={retry} />}
            {!devices && !fleet.error && <LoadingState componentId="DevicesIndex" regionId="list"
              placeholder={DevicesIndexListShape} label="devices" />}
            {shown?.playing.length > 0 && (
              <Section title="Playing now">
                {shown.playing.map(device => <PlayingRow key={device.id} device={device} selected={selected} busy={busy === device.id} onTransport={transport} />)}
              </Section>
            )}
            {(breaks.length > 0 || looks.length > 0) && (
              <Section title="Needs a look">
                {breaks}
                {looks.map(row => <LookRow key={row.cause} row={row} selected={selected} />)}
              </Section>
            )}
            {shown?.used.length > 0 && (
              <Section title="Used in the last 24 hours" aside={<UseMarks now={now} />}>
                {shown.used.map(device => <UsedRow key={device.id} device={device} now={now} selected={selected} />)}
              </Section>
            )}
            {shown?.idle.length > 0 && (
              <section className="devices__section">
                <h2>Not in use</h2>
                <RestingList devices={shown.idle} now={now} selected={selected} />
            </section>
          )}
          {shown?.boards.length > 0 && (
            <FoldedSection title="Boards" line={boardsLine(shown.boards)} open={narrowed}>
              <RestingList devices={shown.boards} now={now} selected={selected} />
            </FoldedSection>
          )}
          {shown?.other.length > 0 && (
            <FoldedSection title="Other gear" line={namesLine(shown.other)} open={narrowed}>
              <RestingList devices={shown.other} now={now} selected={selected} />
            </FoldedSection>
          )}

          {nothing && (narrowed
            ? <EmptyState title="No device matches" hint="Try another word or tab." />
            : <EmptyState title="No devices found" hint="Add a device to get started." />)}
          </section>

          {!narrowed && <StationEquipment names={names} />}
          {!narrowed && (
            <FoldedSection title="Stop controls" line={stops.status?.locked ? 'Timed Stop requested' : stops.status ? 'No active timed Stop' : 'Not available'}>
              <EnforcementStatus {...stops.status?.enforcement} nowMs={stops.nowMs} />
            </FoldedSection>
          )}
        </div>

        {open && (
          <DevicePanel device={open} names={names} now={now} inHousehold={household.has(open.id)}
            hasConsole={household.get(open.id)?.content_control?.provider === 'dayside-android'} onClose={() => setParams({})} onChanged={fleet.reload} />
        )}
      </div>
      <AddDevice opened={adding} onClose={() => setAdding(false)} onAdded={roster.invalidateAfterWrite} />
    </div>
  );
}

function DevicesIndexListShape() {
  return <ListShape count={5} icon="screen" detail trailing className="devices__list" />;
}
