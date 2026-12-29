import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, LoadingState, Select, useKeyedSubmission } from '@/lib/ui';
import { controls, modes } from '../portable/activity.mjs';
import { Identity, Status } from './Progress.jsx';
import { ReadingPosition, SchoolRead } from './SchoolRead.jsx';
import { instructLocation } from './teacherLocation.js';

const labels = { start: 'Start', repeat: 'Repeat', hold: 'Hold', resume: 'Resume', next: 'Next', finish: 'Finish' };
const open = (location, lesson) => instructLocation(location, { view: 'live', lesson, liveAssignment: null });

export function Live({ api }) {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const lesson = query.get('lesson');
  const assignmentId = query.get('liveAssignment');
  return <ReadingPosition>
    <header>
      <h2 tabIndex={-1}>Live</h2>
      {lesson || assignmentId ? <Link state={location.state} to={open(location)}>All live lessons</Link>
        : <Link state={location.state} to={instructLocation(location, { view: 'schedule' })}>Choose a scheduled lesson</Link>}
    </header>
    {lesson ? <Room key={lesson} api={api} sessionId={lesson} /> :
      <SchoolRead load={api.sessions} label="Live lessons">{({ sessions }, deny) => <>
        {assignmentId ? <SchoolRead load={api.enrollments} onDenied={deny} label="Assignment">{({ runs, learners }) => {
          const run = runs.find(row => row.entries.some(item => item.assignmentId === assignmentId));
          const entry = run?.entries.find(row => row.assignmentId === assignmentId);
          return entry && ['ready', 'launched'].includes(entry.state)
            ? <Prepare {...{ api, deny }} assignment={{ assignmentId, title: entry.title, expectedRevision: run.revision }}
              learner={learners.find(item => item.id === run.participantId)} />
            : <p role="alert">This assignment is unavailable. Check the schedule.</p>;
        }}</SchoolRead> : <Prepare {...{ api, deny }} />}
        <section>
          <h3>Unfinished lessons</h3>
          {sessions.length ? <ul>{sessions.map(item => <li className="instruct-line" key={item.sessionId}>
            <Identity id={item.participantId} name={item.name} />
            <Link state={location.state} to={open(location, item.sessionId)}>{item.title}</Link>
            <Status state="incomplete">{modes[item.mode]} · {item.state}</Status>
          </li>)}</ul> : <p>No lessons in progress.</p>}
        </section>
      </>}</SchoolRead>}
  </ReadingPosition>;
}

function Prepare({ api, assignment, learner, deny }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState('instructor-led');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState('');
  const controller = useRef();
  const { run, pending } = useKeyedSubmission();
  useLayoutEffect(() => () => controller.current?.abort(), []);
  function prepare() {
    return run('prepare', async () => {
      const { signal } = controller.current = new AbortController();
      try {
        const input = assignment ? { mode, assignmentId: assignment.assignmentId, expectedRevision: assignment.expectedRevision }
          : { mode, instructions: instructions.trim() };
        const result = await api.openSession(input, signal);
        if (signal.aborted) return;
        if (!result) return deny();
        if (result.error) return setError(result.error);
        navigate(open(location, result.sessionId), { state: location.state });
      } catch {
        if (!signal.aborted) setError('Check unfinished lessons before preparing another lesson.');
      }
    });
  }
  return <section className="instruct-library">
    <h3>{assignment?.title || 'Local lesson'}</h3>
    <fieldset disabled={pending.size > 0}>
      {learner && <Identity {...learner} />}
      {!assignment && <label>Instructions<textarea className="ds-input" rows={3} maxLength={2000} value={instructions}
        placeholder="Clap the rhythm, then play it slowly." onChange={event => setInstructions(event.target.value)} /></label>}
      <label>Lesson mode<Select density="compact" value={mode} onChange={event => setMode(event.target.value)}>
        {Object.entries(modes).filter(([key]) => !assignment || key !== 'independent').map(([key, text]) =>
          <option key={key} value={key}>{text}</option>)}
      </Select></label>
      <Button density="compact" disabled={!assignment && !instructions.trim()} onClick={prepare}>Prepare lesson</Button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </section>;
}

function Room({ api, sessionId }) {
  const [snapshot, setSnapshot] = useState(null);
  const [status, setStatus] = useState('Connecting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = useRef(null);
  useLayoutEffect(() => {
    let ended = false, socket, retry, heartbeat;
    function connect() {
      const ws = socket = api.lessonSocket();
      let generation, sequence = 0, latest, waiting = false, lastFrame = Date.now();
      const write = input => {
        if (ended || ws !== socket || ws.readyState !== 1) return;
        ws.send(JSON.stringify({ ...input, sessionId }));
      };
      ws.onopen = () => write({ type: 'observe' });
      ws.onclose = event => {
        if (ended || socket !== ws) return;
        clearInterval(heartbeat);
        send.current = null;
        setBusy(false);
        setSnapshot(null);
        if (event.code === 1008) return setStatus('Lesson access denied or expired.');
        setStatus('Reconnecting');
        retry = setTimeout(connect, 1200);
      };
      ws.onmessage = event => {
        if (ended || socket !== ws || ws.readyState !== 1) return;
        const frame = JSON.parse(event.data);
        lastFrame = Date.now();
        if (frame.type === 'snapshot') {
          if (frame.sessionId !== sessionId || frame.revision < latest?.revision) return;
          if (frame.control !== 'mine') generation = null;
          latest = frame;
          setSnapshot(frame);
          setStatus('Connected');
          return;
        }
        if (frame.type === 'renew') return;
        waiting = false;
        setBusy(false);
        if (frame.status !== 'accepted') {
          setError('Lesson changed. Reconnecting to check the latest step.');
          ws.close();
          return;
        }
        if (frame.generation) { generation = frame.generation; sequence = 0; }
      };
      heartbeat = setInterval(() => {
        if (Date.now() - lastFrame >= 25000) return ws.close();
        if (generation) write({ type: 'renew', generation });
        else if (latest) write({ type: 'refresh' });
      }, 10000);
      send.current = (action, input) => {
        if (waiting || !latest || ws.readyState !== 1) return;
        const acquiring = action === 'acquire' || action === 'takeover';
        if (!acquiring && !generation) return;
        waiting = true;
        setBusy(true);
        setError('');
        if (action === 'refresh') return write({ type: 'refresh', generation });
        write(acquiring ? { type: action } : {
          type: 'direct', action, ...(input && { input }), generation, sequence: ++sequence, id: crypto.randomUUID(), revision: latest.revision,
        });
      };
    }
    connect();
    return () => {
      ended = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      socket.close();
      send.current = null;
    };
  }, [api, sessionId]);
  if (!snapshot) return status.endsWith('.') ? <p role="alert">{status}</p> : <LoadingState label="Lesson" text={status + '…'} />;
  const { title, participantId, mode, state, instructions, cue, next, control, local, canDirect, pending } = snapshot;
  const provider = api.activities?.get(snapshot.provider);
  const directing = canDirect && control === 'mine';
  const button = (action, text) => <Button key={action} density="compact" variant={action === 'finish' ? 'secondary' : 'primary'}
    disabled={busy || (snapshot.activity?.blocksNavigation && ['finish', 'next'].includes(action))}
    onClick={() => send.current?.(action)}>{text}</Button>;
  return <section className="instruct-library">
    <div className="instruct-line">
      <Identity id={participantId} name={snapshot.name} />
      <span role="status"><Status state={state === 'completed' ? 'complete' : state === 'active' ? 'incomplete' : state}>{status} · {modes[mode]} · {state}</Status></span>
    </div>
    <section>
      <h3>{title}</h3>
      <strong>{cue}</strong>
      {instructions && cue !== instructions && <p>{instructions}</p>}
      {next && <p>Next · {next}</p>}
      {provider && state !== 'completed' && state !== 'ready' && (snapshot.started
        ? <Activity key={snapshot.slotId} {...{ snapshot, provider, busy, send, directing }} />
        : directing && !pending && state === 'active' && button('repeat', 'Begin activity'))}
      {state === 'completed' ? <p>Lesson finished. Completion credit is reviewed separately.</p> :
        canDirect && control === 'mine' ? pending ? <nav aria-label="Activity receipt">
          <p role="status">Waiting for the activity receipt.</p>
          {button('refresh', 'Check receipt')}
        </nav> :
          <nav aria-label="Lesson controls">{controls[state].filter(action => (action !== 'next' || next)
            && (action !== 'repeat' || !provider || snapshot.started))
            .map(action => button(action, labels[action]))}</nav> :
          <nav aria-label="Direction">
            <p>{control === 'busy' ? 'Another screen is directing.' : 'Observing'}</p>
            {canDirect && (control === 'available' ? button('acquire', 'Take control') : local && button('takeover', 'Take over here'))}
          </nav>}
      {error && <p role="alert">{error}</p>}
    </section>
  </section>;
}

function Activity({ snapshot, provider, send, busy, directing }) {
  const handle = useRef();
  const { sessionId, slotId, name, activity, state, pending } = snapshot;
  const active = directing && state === 'active' && !pending;
  useLayoutEffect(() => {
    if (!active) return;
    const opened = provider.open({ sessionId, slotId }, { direct: send.current });
    handle.current = opened;
    return () => { provider.close(opened); handle.current = null; };
  }, [active, provider, send, sessionId, slotId]);
  if (!activity) return null;
  return <Suspense fallback={<LoadingState label="Activity" text="Loading activity…" />}>
    <provider.Lesson view={activity} name={name} busy={busy}
      direct={active ? input => handle.current && provider.dispatch(handle.current, input) : undefined}
      finish={() => send.current?.('finish')} />
  </Suspense>;
}
