import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BootSurface } from '@/lib/ui/BootSurface.jsx';
import { useGamepadKeys } from '../lib/useGamepadKeys.js';
import { antRole } from './evidence.js';
import { useStationHardware } from './useStationHardware.js';
import './HardwareManager.scss';

export const manifest = { id: 'hardware-manager', name: 'Hardware' };
export const HardwareContext = createContext({});
export const useHardware = () => useContext(HardwareContext);
const words = value => ({
  usb_descriptor_timeout: 'USB identification timed out',
  shared_power: 'Automatic port reset unavailable',
  'ant-receiver': 'ANT+ receivers',
}[value] || String(value || 'Unknown').replace(/[_-]/g, ' ').replace(/^./, c => c.toUpperCase()));
const seconds = ms => Math.floor(ms / 1000) + 's';
const when = at => at ? new Date(at).toLocaleString() : 'Unknown';
const label = row => row.label === 'Ant receiver' ? 'ANT+ receivers' : row.label || row.model || words(row.kind || row.id);
const priority = ['unavailable', 'degraded', 'unknown', 'ready'];

export function HardwareProvider({ children }) {
  const station = useStationHardware();
  const [caller, setCaller] = useState(null);
  const launch = (target, slot) => setCaller({ target, slot });
  const close = () => {
    setCaller(null);
    const target = caller.target?.isConnected ? caller.target : document.querySelector('.hw-widget');
    target?.focus({ preventScroll: true });
  };
  if (station.revoked) return <BootSurface />;
  return <HardwareContext.Provider value={{ ...station, launch, open: !!caller }}>
    {children}
    {caller && <HardwareManager initial={caller.slot} onClose={close} />}
  </HardwareContext.Provider>;
}

export function HardwareWidget({ compact = false }) {
  const { report, launch } = useHardware();
  if (!report) return null;
  const worst = priority.map(state => report.snapshot.roles.find(r => r.state === state)).find(Boolean);
  const fault = report.stale || (worst && worst.state !== 'ready');
  const summary = report.stale ? 'Status unknown' : !worst ? 'Inventory'
    : !fault ? 'Ready' : label(worst) + ' · ' + (worst.state === 'unknown' ? 'Unknown' : worst.usable + ' of ' + worst.expected);
  return <button type="button" className={'hw-widget' + (compact ? ' hw-compact' : '')}
    data-fault={!!fault} aria-label={'Hardware · ' + summary} title={'Hardware · ' + summary}
    onClick={event => launch(event.currentTarget)}>
    <span aria-hidden="true">⚙</span> {compact ? 'Hardware' : <>Hardware <small>{summary}</small></>}
  </button>;
}

export function BrokenRadio() {
  return <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M2 2l20 20M4 7a10 10 0 0 0 1 12M8 11a5 5 0 0 0 1 5M17 4a10 10 0 0 1 4 11M15 8a5 5 0 0 1 2 4M12 13v8" />
  </svg>;
}

export function ReceiverWarning() {
  const { report, launch } = useHardware();
  const role = antRole(report?.snapshot);
  if (!role) return null;
  const slots = report.snapshot.slots.filter(s => s.role === role.id);
  const target = slots.find(s => s.function !== 'scanning') || slots[0];
  return <div className="hw-warning" role="status">
    {report.warning && <button type="button" onClick={event => launch(event.currentTarget, target?.id)}>
      <BrokenRadio />{report.warning}
    </button>}
  </div>;
}

function History({ slot }) {
  const { request } = useHardware();
  const [data, setData] = useState(null);
  useEffect(() => {
    let active = true;
    const load = () => request('/history?slot=' + encodeURIComponent(slot.id) + '&minutes=20')
      .then(result => { if (active) setData(result); })
      .catch(() => { if (active) setData(last => last || false); });
    load();
    const timer = setInterval(load, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [request, slot.id]);
  if (!data) return <p>{data === null ? 'Checking history…' : 'History unavailable'}</p>;
  return <>
    <h3>Last 20 minutes</h3>
    {data.events.map((event, i) => <p key={i}>{when(event.at)} · {words(event.outcome)} · {words(event.reason)}</p>)}
    {data.history.some(row => row.accepted != null) &&
      <p>{['accepted', 'invalid', 'frozen'].map(key => data.history.reduce((sum, row) => sum + (row[key] || 0), 0) + ' ' + key).join(' · ')}</p>}
    <table><thead><tr><th>Time</th><th>Packets</th><th>Gaps</th><th>Longest</th><th>dBm</th></tr></thead>
      <tbody>{[...data.history].reverse().map(row => <tr key={row.at}>
        <td>{new Date(row.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
        {row.packets == null ? <td colSpan={4}>No observation</td> : <>
          <td>{row.packets}</td><td>{row.gaps ?? '—'}</td>
          <td>{row.maxGapMs == null ? '—' : row.maxGapMs / 1000 + 's'}</td><td>{row.rssiDbm ?? '—'}</td>
        </>}
      </tr>)}</tbody>
    </table>
  </>;
}

function Detail({ slot, role, age, stale, snapshot }) {
  const hub = slot.location?.split(' · port ')[0];
  const nearby = snapshot.slots.filter(other => other.id !== slot.id && hub &&
    other.location?.startsWith(hub + ' · port ') && other.presence === 'present');
  return <>
    <h2>{label(slot)}</h2>
    <p>{slot.location ? 'Station › ' + slot.location : 'Location unknown'} · {slot.model || 'Model unknown'}</p>
    {slot.presence !== 'present' && slot.lastGoodAt && <p>Last seen here · {when(slot.lastGoodAt)}</p>}
    {nearby.length > 0 && <p>On this hub · {nearby.map(label).join(', ')}</p>}
    <strong>{stale ? 'Last observation' : words(slot.reason || slot.function)}</strong>
    {!stale && slot.power === 'shared_power' && <p>Automatic port reset unavailable · Shared hub power</p>}
    {!stale && role.kind === 'ant-receiver' && slot.function !== 'scanning' && role.usable > 0 &&
      <p>{role.usable} of {role.expected} still scanning</p>}
    <dl>
      <dt>Expected role</dt><dd>{label(role)}</dd>
      <dt>Presence</dt><dd>{words(slot.presence)}</dd>
      <dt>Binding</dt><dd>{words(slot.binding)}</dd>
      <dt>Function</dt><dd>{words(slot.function)}</dd>
      <dt>Last good</dt><dd>{when(slot.lastGoodAt)}</dd>
      <dt>Changed</dt><dd>{when(slot.lastChangedAt)}</dd>
      {slot.nextRetryAt && <><dt>Next retry</dt><dd>{when(slot.nextRetryAt)}</dd></>}
    </dl>
    {role.kind === 'ant-receiver' && <p>
      {slot.lastPacketAgeMs != null && <>Last packet {seconds(slot.lastPacketAgeMs + age)} ago · </>}
      {Number.isFinite(slot.rssiDbm) && slot.lastPacketAgeMs != null ? slot.rssiDbm + ' dBm' : 'Signal strength unavailable'}
    </p>}
    <History key={slot.id} slot={slot} />
  </>;
}

export default function HardwareManager({ initial, onClose }) {
  const { report, progress, run } = useHardware();
  const [selected, select] = useState(initial);
  const panel = useRef(null);
  const list = useRef(null);
  const saved = useRef({ id: initial, top: 0 });
  const snapshot = report?.snapshot;
  const slot = snapshot?.slots.find(s => s.id === selected);
  const back = () => selected ? select(null) : onClose?.();
  const show = id => {
    saved.current = { id, top: list.current.scrollTop };
    select(id);
  };
  useLayoutEffect(() => {
    const root = list.current;
    const rows = [...root.querySelectorAll('button')];
    const target = rows.find(row => row.dataset.slot === saved.current.id) || rows[0] || root;
    root.scrollTop = selected ? 0 : saved.current.top;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest' });
  }, [selected, !!snapshot]);

  function keypress(key) {
    if (document.querySelector('.emergency-overlay, .cycle-lock-screen, .unlock-prompt')) return false;
    const active = document.activeElement;
    const stops = [...panel.current.querySelectorAll('button:not([disabled]),[tabindex="0"]')];
    if (['Escape', 'Backspace', 'BrowserBack', 'GoBack', 'Back', 'ArrowLeft'].includes(key)) back();
    else if (['Enter', 'Select', ' ', 'ArrowRight'].includes(key)) {
      if (stops.includes(active) && (key !== 'ArrowRight' || active.dataset.slot)) active.click();
    } else if (['ArrowUp', 'ArrowDown', 'Tab'].includes(key)) {
      const step = key === 'ArrowUp' ? -1 : 1;
      const area = list.current;
      if (active === area && key !== 'Tab' && (step < 0 ? area.scrollTop > 0 : area.scrollTop + area.clientHeight < area.scrollHeight - 1)) {
        area.scrollBy(0, step * area.clientHeight * .72);
      } else {
        stops[(stops.indexOf(active) + step + stops.length) % stops.length]?.focus();
      }
    } else return false;
    return true;
  }
  useGamepadKeys(true, keypress);
  useEffect(() => {
    const handle = event => {
      if (event.repeat && ['Enter', 'Select', ' ', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!keypress(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  });
  const topology = snapshot?.topology || [];
  const hubs = topology.filter(t => t.kind === 'hub').length;
  const devices = topology.filter(t => !['port', 'hub', 'controller'].includes(t.kind)).length;
  const check = slot ? slot.actions.includes('check') : snapshot?.slots.some(s => s.actions.includes('check'));
  return createPortal(<aside className="hw-panel" ref={panel} role="dialog" aria-modal="true" aria-label="Hardware">
    <header><h2>Hardware</h2>{report && <span>{report.stale ? 'Unknown · ' : ''}Checked {seconds(report.age)} ago</span>}</header>
    <div className="hw-scroll" aria-label={selected ? "Hardware details" : "Hardware list"} ref={list} tabIndex={selected || !snapshot ? 0 : -1}>
      {!snapshot ? 'Hardware unavailable' : slot ? <Detail slot={slot} role={snapshot.roles.find(r => r.id === slot.role)} {...report} />
        : selected ? topology.map(node => <section key={node.id}>
          <strong>{label(node)} · {words(report.stale ? null : node.state)}</strong>
          <div>{[topology.find(t => t.id === node.parent)?.label, node.location, node.kind].filter(Boolean).join(' › ')}</div>
        </section>) : <>
          {snapshot.roles.map(role => <section key={role.id}>
            <h3 data-state={report.stale ? 'unknown' : role.state}>{label(role)}
              <span>{report.stale || role.state === 'unknown' ? 'Unknown' : words(role.state) + ' · ' + role.usable + ' of ' + role.expected}</span>
            </h3>
            {snapshot.slots.filter(s => s.role === role.id).map(s =>
              <button key={s.id} data-slot={s.id} type="button" onClick={() => show(s.id)}
                data-recent={s.presence === 'present' && report.now - Date.parse(s.lastChangedAt) < 10000}>
                <span>{label(s)}<small>{s.location}</small></span>
                <span>{words(report.stale ? null : s.reason || s.function)}
                  {!report.stale && s.lastPacketAgeMs != null && <small>Packets {seconds(s.lastPacketAgeMs + report.age)} ago</small>}
                </span>›
              </button>)}
          </section>)}
          <button data-slot="@all" type="button" onClick={() => show('@all')}>All connected hardware <span>{devices} devices · {hubs} hubs</span>›</button>
        </>}
    </div>
    <div role="status">{progress && [words(progress.state), progress.reason && words(progress.reason)].filter(Boolean).join(' · ')}</div>
    <footer>
      <button type="button" onClick={back}>‹ Back</button>
      {check && <button type="button" disabled={progress?.busy} onClick={() => run('check', slot?.id)}>Check again</button>}
      {!report?.stale && slot?.actions.includes('recover') &&
        <button type="button" disabled={progress?.busy} onClick={() => run('recover', slot.id)}>Recover</button>}
    </footer>
  </aside>, document.body);
}
