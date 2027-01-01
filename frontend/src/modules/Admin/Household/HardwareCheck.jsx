import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, UnstyledButton } from '@mantine/core';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';
import { Callout, createAppLogger, EmptyState, ErrorState, LoadingState } from '@/lib/ui';
import { ago, byPlace, failedFirst, nextWaiting, RESULTS, isAwake, resultLine, startingWith, tally, waitingLine } from './hardwareCheckModel.js';
import './HardwareCheck.scss';

const PATH = '/api/v1/fleet/checks';
const POLL_MS = 2000;
/** How long a check that just passed stays on screen before the next one. */
const SHOW_PASS_MS = 1800;
const logger = createAppLogger('admin').child('hardware-check');

/**
 * Walks a person around the house, one device at a time. Station watches for each device's own signal and ticks the
 * check off by itself; what it cannot see, the person answers. Made for a phone in one hand.
 */
export default function HardwareCheck() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [currentId, setCurrentId] = useState(null);
  const writing = useRef(false);

  const read = useCallback(async (isCurrent, signal) => {
    try {
      const next = await DaysideAPI(PATH, {}, 'GET', { signal });
      // An answer sent after this read began is newer than what it brings.
      if (!isCurrent() || writing.current) return;
      setView(next);
      setError(null);
    } catch (err) {
      if (isCurrent()) setError(err);
    }
  }, []);
  const { reload, poll } = useRefreshableRead(read, { timeoutMs: 10_000 });
  useEffect(() => { reload(); }, [reload]);
  useVisibleRefresh({ intervalMs: POLL_MS, reload, poll });

  const send = async (path, body, then) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      const next = await DaysideAPI(`${PATH}/${path}`, body, 'POST');
      setView(next);
      setError(null);
      then?.(next);
    } catch (err) {
      logger.warn('answer.failed', { path, error: err.message });
      setError(err);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const checks = view?.checks ?? [];
  const running = Boolean(view?.startedAt);
  const current = running ? checks.find(check => check.id === currentId) ?? null : null;

  // With nothing chosen, take the first check still waiting.
  useEffect(() => {
    if (running && !current) setCurrentId(nextWaiting(checks, null)?.id ?? null);
  });

  // A check that passes by itself says so for a moment, then the next one comes up.
  const provedNow = current?.state === 'passed' && current.by === 'signal';
  useEffect(() => {
    if (!provedNow) return undefined;
    navigator.vibrate?.(120);
    const timer = setTimeout(() => setCurrentId(id => nextWaiting(checksRef.current, id)?.id ?? null), SHOW_PASS_MS);
    return () => clearTimeout(timer);
  }, [provedNow, currentId]);
  const checksRef = useRef(checks);
  checksRef.current = checks;

  if (!view) {
    if (!error) return <LoadingState componentId="HardwareCheck" regionId="list"
      placeholder={HardwareCheckListShape} label="Loading the checklist" />;
    return <ErrorState title={error.status === 403 ? 'Only the owner can check hardware' : 'The checklist did not load'} onRetry={reload} />;
  }
  if (!checks.length) {
    return <EmptyState title="No checks yet" message="Add them to hardware/checks.yml in the household folder." />;
  }

  const now = Date.parse(view.at);
  const count = tally(checks);
  const rooms = byPlace(checks);
  const answer = state => send(encodeURIComponent(current.id), { state },
    next => setCurrentId(nextWaiting(next.checks, current.id)?.id ?? null));
  const start = () => send('start', {}, next => setCurrentId(nextWaiting(next.checks, null)?.id ?? null));
  const goTo = id => { setCurrentId(id); window.scrollTo?.({ top: 0 }); };
  const choose = check => (check.state === 'waiting' ? goTo(check.id)
    : send(encodeURIComponent(check.id), { state: 'waiting' }, () => goTo(check.id)));

  return (
    <div className="hardware-check">
      {error && <Callout tone="warning" role="status" className="hardware-check__offline">Station is not answering. Trying again.</Callout>}
      {!running && <Plan rooms={rooms} total={checks.length} now={now} start={start} busy={busy} />}
      {current && <Step check={current} room={rooms.find(([place]) => place === current.place)[1]} now={now} answer={answer} busy={busy} />}
      {running && !current && !count.waiting && <Results rooms={rooms} total={checks.length} count={count} choose={choose} start={start} busy={busy} />}
      {current && (
        <div className="hardware-check__all">
          {startingWith(rooms, current.place).map(([place, list]) => (
            <section key={place} className={place === current.place ? 'is-here' : undefined}>
              <h2>{place}<span>{tally(list).done} of {list.length}</span></h2>
              <DeviceRows list={list} current={current} choose={choose} busy={busy} />
            </section>
          ))}
          <Button variant="subtle" color="gray" onClick={start} disabled={busy}>Start over</Button>
        </div>
      )}
    </div>
  );
}

/** Before a round: where it goes, and what has worked lately without one. */
function Plan({ rooms, total, now, start, busy }) {
  return <>
    <section className="hardware-check__step">
      <h1>Hardware check</h1>
      <p className="hardware-check__do">Try each device where it lives. Station ticks it off when it hears from it.</p>
      <Button size="lg" onClick={start} loading={busy}>Start with {total} devices</Button>
    </section>
    <dl className="hardware-check__plan">
      {rooms.map(([place, list]) => {
        const recent = list.filter(check => check.lastWorkedAt).sort((a, b) => b.lastWorkedAt.localeCompare(a.lastWorkedAt))[0];
        return <div key={place}>
          <dt>{place}</dt>
          <dd>{list.map(check => check.name).join(', ')}</dd>
          {recent && <dd className="hardware-check__worked">{recent.name} worked {ago(recent.lastWorkedAt, now)}</dd>}
        </div>;
      })}
    </dl>
  </>;
}

/** One device: what to do, and whether Station has heard it. */
function Step({ check, room, now, answer, busy }) {
  const waiting = check.state === 'waiting';
  return (
    <section className={`hardware-check__step is-${check.state}`}>
      <p className="hardware-check__place">{check.place}<span>{room.indexOf(check) + 1} of {room.length}</span></p>
      <Strip list={room} current={check} />
      <h1>{check.name}</h1>
      <div className="hardware-check__task">
        <p className="hardware-check__do">{check.do}</p>
        {waiting && check.help && <p className="hardware-check__help">{check.help}</p>}
      </div>
      {check.automatic ? (
        <figure className="hardware-check__monitor">
          <Trace state={waiting ? (isAwake(check, now) ? 'awake' : 'waiting') : check.state} />
          <figcaption aria-live="polite">{waiting ? waitingLine(check, now) : resultLine(check)}</figcaption>
        </figure>
      ) : <p className="hardware-check__ask" aria-live="polite">{waiting ? waitingLine(check, now) : resultLine(check)}</p>}
      {waiting && (
        <div className="hardware-check__answers">
          {!check.automatic && <Button size="lg" onClick={() => answer('passed')} disabled={busy}>Yes</Button>}
          <Button size="lg" variant="default" onClick={() => answer('failed')} disabled={busy}>{check.automatic ? 'Not working' : 'No'}</Button>
          <Button size="lg" variant="subtle" color="gray" onClick={() => answer('skipped')} disabled={busy}>Skip</Button>
        </div>
      )}
    </section>
  );
}

/** The line Station is listening on: flat until the device wakes, then one clear beat when it proves itself. */
const TRACES = {
  waiting: 'M0 40 H360',
  awake: 'M0 40 H60 l6 -7 l8 14 l8 -14 l6 7 H150 l6 -7 l8 14 l8 -14 l6 7 H240 l6 -7 l8 14 l8 -14 l6 7 H360',
  passed: 'M0 40 H140 l10 -8 l10 8 h10 l8 10 l14 -46 l14 64 l10 -28 h12 l12 -12 l12 12 H360',
};

function Trace({ state }) {
  return (
    <svg className={`hardware-check__trace is-${state}`} viewBox="0 0 360 80" preserveAspectRatio="none" aria-hidden="true">
      <path d={TRACES[state] ?? TRACES.waiting} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** What needs attention first, each one ready to try again; what works is only named. */
function Results({ rooms, total, count, choose, start, busy }) {
  const again = rooms.flatMap(([, list]) => list).filter(check => check.state !== 'passed').sort(failedFirst);
  return <>
    <section className="hardware-check__step">
      <h1>{count.failed ? `${count.failed} not working` : again.length ? 'All tried devices work' : 'Everything works'}</h1>
      <p className="hardware-check__do">{count.passed} of {total} devices work.{again.length > 0 && ' Tap one below to try it again.'}</p>
      {again.length > 0 && <DeviceRows list={again} choose={choose} busy={busy} places />}
      <Button size="lg" variant="default" onClick={start} disabled={busy}>Start a new check</Button>
    </section>
    <dl className="hardware-check__plan">
      {rooms.map(([place, list]) => {
        const working = list.filter(check => check.state === 'passed');
        return working.length > 0 && <div key={place}><dt>Working in {place}</dt><dd>{working.map(check => check.name).join(', ')}</dd></div>;
      })}
    </dl>
  </>;
}

/** One mark per device in a room. */
const Strip = ({ list, current }) => (
  <ol className="hardware-check__strip" aria-hidden="true">
    {list.map(item => <li key={item.id} className={item.id === current?.id ? `is-now is-${item.state}` : `is-${item.state}`} />)}
  </ol>
);

function DeviceRows({ list, current, choose, busy, places = false }) {
  return (
    <ul className="hardware-check__rows">
      {list.map(check => (
        <li key={check.id}>
          <UnstyledButton onClick={() => choose(check)} disabled={busy} aria-current={check.id === current?.id || undefined} className={`is-${check.state}`}>
            <span>{check.name}{places && <small>{check.place}</small>}</span>
            {check.state !== 'waiting' && <small>{RESULTS[check.state]}</small>}
          </UnstyledButton>
        </li>
      ))}
    </ul>
  );
}

function HardwareCheckListShape() {
  return <ListShape count={4} icon="check" detail className="hardware-check" itemClass="hardware-check__step" />;
}
