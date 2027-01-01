import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconChevronLeft, IconRefresh, IconTool } from '@tabler/icons-react';
import { BootSurface } from '@/lib/ui/BootSurface.jsx';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useGamepadKeys } from '../lib/useGamepadKeys.js';
import { useStationHardware } from './useStationHardware.js';
import { DeviceIcon } from './icons.jsx';
import { antRole } from './evidence.js';
import { nextControl } from './focus.js';
import { describe, notice, outcome } from './view.js';
import './HardwareManager.scss';

export const manifest = { id: 'hardware-manager', name: 'Hardware' };
export const HardwareContext = createContext({});
export const useHardware = () => useContext(HardwareContext);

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

/** The settings row before the garage computer has answered. */
export function HardwareRowShape({ className = '' }) {
  return <div className={'hw-widget ' + className} aria-hidden="true">
    <IconTool size={24} stroke={1.75} />
    <span>Hardware</span>
    <small><SkeletonText width="7ch" /></small>
  </div>;
}

/** The hardware screen before its report: the verdict, the hub's ports and the list. */
export function HardwareShape() {
  return <>
    <main aria-hidden="true">
      <h1><SkeletonText width="14ch" /></h1>
      <p><SkeletonText width="28ch" /></p>
    </main>
    <div className="hw-hubs" aria-hidden="true"><figure>
      <figcaption><SkeletonText width="10ch" /></figcaption>
      <ol data-many={false}>{[1, 2, 3, 4].map(n => <li key={n}><button type="button" disabled tabIndex={-1}>
        <b><SkeletonText width="1ch" /></b><i /><span><SkeletonText width="80%" /></span>
      </button></li>)}</ol>
    </figure></div>
    <div className="hw-list" aria-hidden="true"><section>
      <h2><SkeletonText width="8ch" /></h2>
      <ul>{[1, 2, 3].map(n => <li key={n}><button type="button" disabled tabIndex={-1}>
        <Skeleton circle style={{ width: '1.5em', height: '1.5em' }} /><span><SkeletonText width="12ch" /></span>
      </button></li>)}</ul>
    </section></div>
  </>;
}

/** The way in, from a settings list. */
export function HardwareWidget({ className = '' }) {
  const { report, waiting, launch } = useHardware();
  if (!report) return waiting ? <HardwareRowShape className={className} /> : null;
  const fault = notice(report);
  return <button type="button" className={'hw-widget ' + className} data-fault={!!fault}
    onClick={event => launch(event.currentTarget, fault?.itemId)}>
    <IconTool size={24} stroke={1.75} aria-hidden="true" />
    <span>Hardware</span>
    <small>{report.stale ? 'Not updating' : fault ? 'Needs attention' : 'Working'}</small>
  </button>;
}

/** On Home, only while something is wrong. */
export function HardwareNotice() {
  const { report, launch } = useHardware();
  const fault = notice(report);
  if (!fault) return null;
  return <button type="button" className="hw-notice" onClick={event => launch(event.currentTarget, fault.itemId)}>
    <DeviceIcon name="failed" />{fault.text}
  </button>;
}

export function BrokenRadio() {
  return <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M2 2l20 20M4 7a10 10 0 0 0 1 12M8 11a5 5 0 0 0 1 5M17 4a10 10 0 0 1 4 11M15 8a5 5 0 0 1 2 4M12 13v8" />
  </svg>;
}

/**
 * Over the picture during a workout, only while something is wrong. The
 * receivers come first (`report.warning`; the name comes from the household):
 * they are what a workout loses. Then any other fault.
 */
export function HardwareAlert() {
  const { report, launch } = useHardware();
  const view = useMemo(() => describe(report), [report]);
  const receivers = view?.items.filter(i => i.kind === 'ant-receiver') ?? [];
  const bad = receivers.filter(i => i.bad);
  const radio = !antRole(report?.snapshot) || !report.warning ? null
    : bad.length === 1 && receivers.length > 1 && !report.stale
      ? bad[0].name + (bad[0].condition === 'missing' ? ' unplugged' : ' not working') : report.warning;
  const fault = radio ? null : notice(report);
  return <div className="hw-alert" role="status">
    {(radio || fault) && <button type="button"
      onClick={event => launch(event.currentTarget, radio ? (bad[0] ?? receivers[0])?.id : fault.itemId)}>
      {radio ? <BrokenRadio /> : <DeviceIcon name="failed" />}<span>{radio || fault.text}</span>
    </button>}
  </div>;
}

const when = at => at ? new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : null;
const words = value => String(value ?? '').replace(/[_-]/g, ' ').replace(/^./, c => c.toUpperCase());

/** The last 20 minutes of one receiver, for finding a weak spot in the garage. */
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
  if (!data) return <p>{data === null ? 'Reading the last 20 minutes…' : 'The last 20 minutes can’t be read right now.'}</p>;
  return <>
    <h2>Last 20 minutes</h2>
    {data.events.map((event, i) => <p key={i}>{when(event.at)}: {[event.outcome, event.reason].filter(Boolean).map(words).join(', ')}</p>)}
    {data.history.some(row => row.accepted != null) &&
      <p>{['accepted', 'invalid', 'frozen'].map(key => data.history.reduce((sum, row) => sum + (row[key] || 0), 0) + ' ' + key).join(' · ')}</p>}
    <table><thead><tr><th>Time</th><th>Messages</th><th>Gaps</th><th>Longest gap</th><th>Signal (dBm)</th></tr></thead>
      <tbody>{[...data.history].reverse().map(row => <tr key={row.at}>
        <td>{new Date(row.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
        {row.packets == null ? <td colSpan={4}>Nothing recorded</td> : <>
          <td>{row.packets}</td><td>{row.gaps ?? '—'}</td>
          <td>{row.maxGapMs == null ? '—' : row.maxGapMs / 1000 + 's'}</td><td>{row.rssiDbm ?? '—'}</td>
        </>}
      </tr>)}</tbody>
    </table>
  </>;
}


function Technical({ item, report }) {
  const { slot } = item;
  const { topology } = report.snapshot;
  const facts = [['Model', slot?.model], ['Port', item.portId], ['Last worked', when(slot?.lastGoodAt)], ['Last changed', when(slot?.lastChangedAt)],
    ['Next try', when(slot?.nextRetryAt)], ['Signal', !report.stale && Number.isFinite(slot?.rssiDbm) ? slot.rssiDbm + ' dBm' : null],
    ['Reported as', !report.stale && slot && [slot.presence, slot.binding, slot.function, slot.reason].filter(v => v && v !== 'unknown').map(words).join(', ')],
  ].filter(([, value]) => value);
  return <>
    <section>
      <h1>{item.name}</h1>
      {item.detail && <p>{item.detail}</p>}
      <dl>{facts.map(([name, value]) => <React.Fragment key={name}><dt>{name}</dt><dd>{value}</dd></React.Fragment>)}</dl>
      {item.kind === 'ant-receiver' && <History key={slot.id} slot={slot} />}
    </section>
    <section>
      <h2>Everything attached to the garage computer</h2>
      <ul>{topology.filter(t => !['port', 'controller'].includes(t.kind)).map(t => <li key={t.id}>
        <span>{t.label || 'New device'}</span><small>{[words(t.kind), t.id].join(', ')}</small>
      </li>)}</ul>
    </section>
  </>;
}

const BACK = ['Escape', 'Backspace', 'BrowserBack', 'GoBack', 'Back'];
const PRESS = ['Enter', 'Select', ' '];

export default function HardwareManager({ initial, onClose }) {
  const { report, waiting, progress, run } = useHardware();
  const view = useMemo(() => describe(report), [report]);
  const [open, setOpen] = useState(initial ?? view?.first ?? view?.items[0]?.id ?? null);
  const [technical, setTechnical] = useState(null);
  const [answer, setAnswer] = useState('');
  const panel = useRef(null);
  const wasTechnical = useRef(null);
  const back = () => technical ? setTechnical(null) : onClose?.();
  const canCheck = report?.snapshot.slots.some(s => s.actions?.includes('check'));

  const check = async () => {
    setAnswer('');
    const done = await run('check');
    if (done) setAnswer(outcome(view, describe(done.report), done) ?? '');
  };

  useLayoutEffect(() => {
    const root = panel.current;
    const target = technical ? root.querySelector('[data-back]')
      : root.querySelector(wasTechnical.current ? '[data-technical]' : '[data-check]') ?? root.querySelector('button');
    target?.focus({ preventScroll: true });
    wasTechnical.current = technical;
  }, [technical, !!view]);

  function keypress(key, backwards) {
    if (document.querySelector('.emergency-overlay, .cycle-lock-screen, .unlock-prompt')) return false;
    const active = document.activeElement;
    const stops = [...panel.current.querySelectorAll('button:not([disabled])')];
    const inside = stops.includes(active);
    if (BACK.includes(key)) back();
    else if (PRESS.includes(key)) { if (inside) active.click(); }
    else if (key === 'Tab') stops[(stops.indexOf(active) + (backwards ? stops.length - 1 : 1)) % stops.length]?.focus();
    else if (key.startsWith('Arrow')) {
      const next = inside ? nextControl(active, stops, key) : stops[0];
      const scroller = panel.current.querySelector('.hw-technical');
      if (next) next.focus();
      else if (scroller && ['ArrowUp', 'ArrowDown'].includes(key)) scroller.scrollBy(0, (key === 'ArrowUp' ? -.7 : .7) * scroller.clientHeight);
    } else return false;
    return true;
  }
  useGamepadKeys(true, key => keypress(key));
  useEffect(() => {
    const handle = event => {
      if (event.repeat && PRESS.includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!keypress(event.key, event.shiftKey)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  });

  const toggle = id => setOpen(now => now === id ? null : id);
  const item = view?.items.find(i => i.id === technical);
  const gone = !!technical && !!view && !item;
  useEffect(() => { if (gone) setTechnical(null); }, [gone]);
  const busy = !!progress?.busy;
  return createPortal(<div className={'hw-screen' + (view?.stale ? ' is-old' : '')} ref={panel} role="dialog" aria-modal="true" aria-label="Hardware">
    <button type="button" className="hw-back" data-back onClick={back}><IconChevronLeft size={24} aria-hidden="true" />{item ? 'Back to Hardware' : 'Hardware'}</button>
    {!view && waiting ? <HardwareShape /> : !view ? <p className="hw-none">The garage computer hasn’t reported its hardware yet.</p>
      : item ? <div className="hw-technical"><Technical item={item} report={report} /></div> : <>
        <main>
          <h1>{view.title}</h1>
          <p>{view.text}</p>
          <div className="hw-act">
            {canCheck && <button type="button" className="hw-check" data-check aria-disabled={busy} onClick={busy ? undefined : check}>
              <IconRefresh size={20} aria-hidden="true" />{busy ? 'Checking…' : 'Check again'}
            </button>}
            <span role="status">{answer}</span>
          </div>
        </main>
        <div className="hw-hubs">{view.hubs.map(hub => <figure key={hub.id}>
          <figcaption>{hub.name}{hub.note && <small> {hub.note}</small>}</figcaption>
          <ol data-many={hub.ports.length > 4}>{hub.ports.map(port => <li key={port.id}>
            <button type="button" disabled={port.free || (!port.itemId && !port.bad)} data-port={port.id} data-state={port.bad ? 'bad' : port.was ? 'was' : port.faulty ? 'faulty' : port.free ? 'free' : undefined}
              data-on={!!port.itemId && !port.was && port.itemId === open} aria-label={'Port ' + port.number + ': ' + port.name}
              onClick={() => port.bad ? setAnswer('Push the plug in port ' + port.number + ' in firmly, then press Check again.') : setOpen(port.itemId)}>
              <b>{port.number}</b><i>{!port.free && <DeviceIcon name={port.bad ? 'failed' : port.icon} size={26} />}</i><span>{port.name}</span>
            </button>
          </li>)}</ol>
        </figure>)}</div>
        <div className="hw-list">{view.groups.map(group => <section key={group.name}>
          <h2>{group.name}</h2>
          <ul>{group.items.map(i => <li key={i.id}>
            <button type="button" data-slot={i.id} data-bad={i.bad} aria-expanded={open === i.id} onClick={() => toggle(i.id)}>
              <DeviceIcon name={i.icon} /><span>{i.name}</span>
              {i.status ? <small>{i.status}</small> : !view.stale && <IconCheck size={20} role="img" aria-label="Working" />}
            </button>
            {open === i.id && <div className="hw-detail"><p>{i.detail.replace(/port (?=\d)/g, 'port\u00a0')}</p>
              <button type="button" data-technical onClick={() => setTechnical(i.id)}>Technical details</button></div>}
          </li>)}</ul>
        </section>)}</div>
      </>}
  </div>, document.body);
}
