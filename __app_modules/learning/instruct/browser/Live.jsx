import { MediaControls } from './MediaControls.jsx';
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, ConfirmModal, Select, Sheet, useKeyedSubmission } from '@/lib/ui';
import { PresentationControls, usePresentationPreview } from '../../../../__capabilities/presentation/browser/public.mjs';
import { ClipPlayer, PrivatePreview } from './ClipPlayer.jsx';
import { controls, modes, wholeClip } from '../portable/activity.mjs';
import { Identity, Status } from './Progress.jsx';
import { ReadingPosition, SchoolRead, Waiting } from './SchoolRead.jsx';
import { AssignmentsShape, LessonShape, LiveShape } from './shapes.jsx';
import { savedCallId } from '../../../../__capabilities/calling/browser/public.mjs';
import { Places } from './visit/Places.jsx';
import { instructLocation } from './teacherLocation.js';

const requestsDirection = action => action === 'acquire' || action === 'takeover';
const labels = { start: 'Start', repeat: 'Repeat', hold: 'Hold', resume: 'Resume', next: 'Next', finish: 'Finish' };
const open = (location, lesson) => instructLocation(location, { view: 'live', lesson, liveAssignment: null });

const hosts = { school: 'School', piano: 'Piano', fitness: 'Fitness' };
const lost = 'Lesson connection lost.';
// The server closes a replaced direction and ended access the same way.
const closedHere = 'This lesson closed on this screen. Another screen may have taken over, or your access ended.';

export function ParticipantAssignments({ api, host }) {
  const [lesson, setLesson] = useState(null);
  const [error, setError] = useState('');
  const controller = useRef();
  const { run, pending } = useKeyedSubmission();
  useLayoutEffect(() => () => controller.current?.abort(), []);
  const load = useCallback(signal => api.hostAssignments(host, signal), [api, host]);
  function openAssignment({ assignmentId, revision, continuation }, deny) {
    if (continuation) return setLesson({ assignmentId, sessionId: continuation.sessionId });
    return run('launch', async () => {
      const { signal } = controller.current = new AbortController();
      setError('');
      try {
        const result = await api.openSession({ mode: 'supervised', participant: true, assignmentId, expectedRevision: revision }, signal);
        if (signal.aborted) return;
        if (!result) return deny();
        if (result.error) return setError(result.error);
        setLesson({ assignmentId, sessionId: result.sessionId });
      } catch {
        if (!signal.aborted) setError('Close and reopen assignments to check the latest lesson.');
      }
    });
  }
  return <section className="instruct-overview">
    {lesson ? <>
      <Button density="compact" variant="secondary" onClick={() => setLesson(null)}>All assignments</Button>
      <Room api={api} {...lesson} />
    </> : <SchoolRead componentId="Live.ParticipantAssignments" regionId="Assignments" load={load} label="My assignments" placeholder={AssignmentsShape}>{({ assignments }, deny) => <>
      <h3>{hosts[host]} assignments</h3>
      {assignments.length ? <ul>{assignments.map(item => {
        const live = item.continuation;
        const next = live?.provider?.split('.')[0];
        return <li key={item.assignmentId} className="instruct-line">
          <Button density="compact" disabled={pending.size > 0} onClick={() => openAssignment(item, deny)}>
            {item.title} · {item.effectiveDate || 'Step ' + item.position}
          </Button>
          {!live && <span>Supervised lesson</span>}
          {live && <Status state="incomplete">{live.handoff ? 'Handoff offered' : live.state}
            {Object.hasOwn(hosts, next) && ' · ' + hosts[next]}</Status>}
        </li>;
      })}</ul> : <p>No released assignments for this account.</p>}
      {error && <p role="alert">{error}</p>}
    </>}</SchoolRead>}
  </section>;
}

export function Live({ api }) {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const lesson = query.get('lesson');
  const assignmentId = query.get('liveAssignment');
  const [{ resumeId, visitPage }, setVisitPage] = useState(() => ({ resumeId: savedCallId(), visitPage: 0 }));
  useEffect(() => {
    // A cache restore keeps the old React tree, but pagehide released its media.
    const restore = event => {
      if (event.persisted) setVisitPage(previous => ({ resumeId: savedCallId(), visitPage: previous.visitPage + 1 }));
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  const [visiting, setVisiting] = useState(Boolean(api.calls && resumeId && !lesson && !assignmentId));
  return <ReadingPosition>
    <header>
      <h2 tabIndex={-1}>Lessons</h2>
      {lesson || assignmentId ? <Link state={location.state} to={open(location)}>All lessons</Link>
        : <Link state={location.state} to={instructLocation(location, { view: 'schedule' })}>Choose a scheduled lesson</Link>}
    </header>
    {api.calls && !lesson && !assignmentId && <Places key={visitPage} calls={api.calls} resumeId={resumeId} activities={api.stageProviders} onVisiting={setVisiting} />}
    <div className="visit-rest" hidden={visiting}>
    {lesson ? <Room key={lesson} api={api} sessionId={lesson} /> :
      <SchoolRead componentId="Live" regionId="Live" load={api.sessions} label="Live lessons" placeholder={LiveShape}>{({ sessions }, deny) =>
        <>
        {assignmentId && !sessions.some(row => row.assignmentId === assignmentId) ? <SchoolRead componentId="Live" regionId="Assignments" load={api.enrollments} onDenied={deny} label="Assignment" placeholder={AssignmentsShape}>{({ runs, learners }) => {
          const run = runs.find(row => row.entries.some(item => item.assignmentId === assignmentId));
          const entry = run?.entries.find(row => row.assignmentId === assignmentId);
          return entry && ['ready', 'launched'].includes(entry.state)
            ? <Prepare {...{ api, deny }} assignment={{ assignmentId, title: entry.title, expectedRevision: run.revision }}
              learner={learners.find(item => item.id === run.participantId)} />
            : <p role="alert">This assignment is unavailable. Check the schedule.</p>;
        }}</SchoolRead> : assignmentId ? <p>Continue the existing lesson below.</p> : <Prepare {...{ api, deny }} />}
        <section>
          <h3>Unfinished lessons</h3>
          {sessions.length ? <ul>{sessions.filter(row => !assignmentId || row.assignmentId === assignmentId).map(item => <li className="instruct-line" key={item.sessionId}>
            <Identity id={item.participantId} name={item.name} />
            <Link state={location.state} to={open(location, item.sessionId)}>{item.title}</Link>
            <Status state="incomplete">{modes[item.mode]} · {item.handoff ? 'Handoff offered' : item.state}</Status>
          </li>)}</ul> : <p>No lessons in progress.</p>}
        </section>
      </>}</SchoolRead>}
    </div>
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

function Room({ api, sessionId, assignmentId }) {
  // Owned by this room, never published. Keep unfinished local work when
  // the socket reconnects or another screen temporarily takes direction.
  const localDraft = useRef(null);
  const [sendingPreview, setSendingPreview] = useState(false);
  const [attempt, reconnect] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  const [voice, setVoice] = useState(false);
  const [overlayHost, setOverlayHost] = useState(null);
  const [cueHost, setCueHost] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  // The call outlives a lesson resync. It ends with the session, with lost
  // access, or when this room closes.
  const [media, setMedia] = useState(null);
  const [status, setStatus] = useState('Connecting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = useRef(null);
  useLayoutEffect(() => {
    let ended = false, socket, retry, heartbeat, failures = 0;
    function connect() {
      const ws = socket = api.lessonSocket();
      let generation, sequence = 0, latest, waiting = 0, sentAt, stopping = false, lastFrame = Date.now();
      let awaitingCompletion = false;
      const sent = [];
      const write = input => {
        if (ended || ws !== socket || ws.readyState !== 1) return;
        ws.send(JSON.stringify({ ...input, sessionId }));
      };
      ws.onopen = () => write({ type: 'observe', assignmentId });
      const disconnected = code => {
        if (ended || socket !== ws) return;
        socket = null;
        clearInterval(heartbeat);
        send.current = null;
        setBusy(false);
        setSnapshot(null);
        if (code === 1008) {
          setMedia(null);
          return setStatus(closedHere);
        }
        if (failures >= 3) return setStatus(lost);
        setStatus('Reconnecting');
        retry = setTimeout(connect, 1200 * 2 ** failures++);
      };
      ws.onclose = event => disconnected(event.code);
      ws.onmessage = event => {
        if (ended || socket !== ws || ws.readyState !== 1) return;
        const frame = JSON.parse(event.data);
        lastFrame = Date.now();
        if (frame.type === 'snapshot') {
          if (frame.sessionId !== sessionId || frame.revision < latest?.revision) return;
          if (frame.control !== 'mine') generation = null;
          failures = 0;
          latest = frame;
          setSnapshot(frame);
          setMedia(frame.state !== 'completed' && frame.media ? { token: frame.media, coach: frame.provider === 'fitness.workout' } : null);
          setStatus('Connected');
          return;
        }
        if (frame.type === 'renew') {
          if (frame.status !== 'accepted') { setSnapshot(null); ws.close(); }
          return;
        }
        const kind = sent.shift();
        if (waiting) --waiting;
        if (!waiting) {
          stopping = false;
          awaitingCompletion = false;
        }
        setSendingPreview(false);
        setBusy(waiting > 0);
        if (frame.status !== 'accepted') {
          // A refused command changed nothing. Stay connected, so a call in
          // progress continues, and show the lesson as it stands now.
          if (kind === 'direct' && sequence) --sequence;
          setError(requestsDirection(frame.type) ? 'Another screen is directing this lesson. Nothing changed here.'
            : 'The lesson changed before that reached it, so nothing happened. This is the latest step. Try again.');
          write({ type: 'refresh' });
          return;
        }
        if (frame.generation) { generation = frame.generation; sequence = 0; }
      };
      heartbeat = setInterval(() => {
        // Renewals may still succeed when a command reply was lost. Retire
        // the endpoint locally even if the socket never finishes closing.
        const now = Date.now();
        if (now - lastFrame >= 25000 || (waiting && now - sentAt >= 25000)) {
          disconnected();
          ws.close();
          return;
        }
        // Finish and receipt reconciliation can release direction before
        // the completed snapshot reaches us. Keep the timeout above active.
        if (awaitingCompletion) return;
        if (generation) write({ type: 'renew', generation });
        else if (latest) write({ type: 'refresh' });
      }, 10000);
      send.current = (action, input, { withdraw, contributionToken, slotId } = {}) => {
        const stop = (action === 'dismiss' && latest?.presentation?.status === 'pending')
          || (action === 'contribute' && withdraw);
        if ((waiting && !stop) || stopping || !latest || ws.readyState !== 1) return;
        const acquiring = requestsDirection(action);
        const contributing = action === 'contribute';
        if (!acquiring && !generation && !contributing && action !== 'redeem') return;
        if (!waiting) {
          sentAt = Date.now();
          awaitingCompletion = action === 'finish' || action === 'refresh';
        }
        setSendingPreview(input?.type === 'preview');
        ++waiting;
        sent.push(acquiring || action === 'offer' || action === 'redeem' || contributing || action === 'refresh' ? action : 'direct');
        stopping = stop;
        setBusy(true);
        setError('');
        if (action === 'offer') return write({ type: action, generation, revision: latest.revision });
        if (action === 'redeem') return write({ type: action, token: latest.handoff.token });
        if (contributing) return write({ type: action, slotId, contributionToken, input });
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
      socket?.close();
      send.current = null;
    };
  }, [api, sessionId, assignmentId, attempt]);
  const call = media && <MediaControls api={api} key={media.token} token={media.token}
    canShare={!previewing && !snapshot?.captureDisabled} onVoice={setVoice} host={overlayHost || cueHost} coach={media.coach} />;
  const retry = () => { setStatus('Connecting'); reconnect(value => value + 1); };
  const offline = !snapshot && ([lost, closedHere].includes(status) ? <div>
    <p role="alert">{status}</p>
    <Button density="compact" onClick={retry}>Reconnect</Button>
  </div> : <><p role="status">{status}…</p><Waiting componentId="Live.Room" regionId="Lesson" label="lesson" placeholder={LessonShape} /></>);
  if (offline) return call ? <section className="instruct-library">{offline}<section>{call}</section></section> : offline;
  const { title, participantId, mode, state, instructions, cue, next, control, local, canDirect, pending } = snapshot;
  const provider = api.activities?.get(snapshot.provider);
  const directing = canDirect && control === 'mine';
  const button = (action, text) => <Button key={action} density="compact" variant={action === 'finish' ? 'secondary' : 'primary'}
    disabled={busy || (Boolean(snapshot.presentation) && !requestsDirection(action))
      || (snapshot.teaching?.turn === 'demonstrator' && !requestsDirection(action))
      || (snapshot.activity?.blocksNavigation && ['finish', 'next'].includes(action))}
    onClick={() => send.current?.(action)}>{text}</Button>;
  return <section className="instruct-library">
    <div className="instruct-line">
      <Identity id={participantId} name={snapshot.name} />
      <span role="status"><Status state={state === 'completed' ? 'complete' : state === 'active' ? 'incomplete' : state}>{status} · {modes[mode]} · {state}</Status></span>
    </div>
    <section>
      <h3>{title}</h3>
      {!snapshot.cues && <strong>{cue}</strong>}
      {instructions && cue !== instructions && <p>{instructions}</p>}
      {next && !snapshot.cues && <p>Next · {next}</p>}
      {snapshot.guardianPresent && <p role="status">Guardian present</p>}
      {call}
      {provider && state !== 'completed' && state !== 'ready' && (snapshot.started
        ? <Activity key={snapshot.slotId} {...{ snapshot, provider, send, directing, setCueHost, voice, sendingPreview, localDraft }} busy={busy || Boolean(snapshot.presentation)} />
        : directing && !pending && state === 'active' && button('repeat', 'Begin activity'))}
      {snapshot.cues && directing && <CueControls key={'cues:' + snapshot.slotId} {...{ snapshot, busy, send, cueHost, setPreviewing }} findClips={api.findClips} />}
      {snapshot.presentation?.args && <Overlay key={'overlay:' + snapshot.presentation.index} live={snapshot.presentation} cueHost={cueHost} setOverlayHost={setOverlayHost}
        dismiss={directing ? () => send.current?.('dismiss') : undefined} />}
      {api.handoff !== false && snapshot.assignmentId && state === 'paused' && !pending && directing &&
        (snapshot.handoff ? <p role="status">Waiting for the learner to accept on another screen. Resuming here cancels the offer.</p>
          : <nav aria-label="Handoff">
            {button('offer', 'Offer handoff')}
            <span>The learner has one minute to open this lesson on another screen and accept.</span>
          </nav>)}
      {state === 'completed' ? <p>Lesson finished. Completion credit is reviewed separately.</p> :
        canDirect && control === 'mine' ? pending ? <nav aria-label="Activity receipt">
          <p role="status">Waiting for the activity receipt.</p>
          {button('refresh', 'Check receipt')}
        </nav> :
          <nav aria-label="Lesson controls">{controls[state].filter(action => (action !== 'next' || (next && !snapshot.cues))
            && (action !== 'repeat' || !provider || snapshot.started))
            .map(action => button(action, labels[action]))}</nav> :
          <nav aria-label="Direction">
            <p>{control === 'busy' ? 'Another screen is directing.' : 'Observing'}</p>
            {snapshot.handoff?.token && button('redeem', 'Accept handoff')}
            {canDirect && (control === 'available' ? button('acquire', 'Take control') : local && button('takeover', 'Take over here'))}
          </nav>}
      {error && <p role="alert">{error}</p>}
    </section>
  </section>;
}

function Activity({ snapshot, provider, send, busy, directing, setCueHost, voice, sendingPreview, localDraft }) {
  const handle = useRef();
  const { sessionId, slotId, name, activity, state, pending, teaching } = snapshot;
  const [watching, watch] = useState(false);
  const active = directing && state === 'active' && !pending;
  useLayoutEffect(() => {
    if (!active) return;
    const opened = provider.open({ sessionId, slotId }, { direct: send.current });
    handle.current = opened;
    return () => { provider.close(opened); handle.current = null; };
  }, [active, provider, send, sessionId, slotId]);
  if (!activity) return null;
  const demonstrating = teaching?.turn === 'demonstrator';
  const moves = teaching?.moves ?? [];
  const move = (key, label) => active && moves.includes(key) && (
    <Button density="compact" disabled={busy} onClick={() => send.current?.('activity', { type: 'teaching', move: key })}>
      {label}
    </Button>
  );
  return <Suspense fallback={<Waiting componentId="Live.Activity" regionId="Lesson" waitType="code" label="activity" placeholder={LessonShape} />}>
    {teaching && <nav aria-label="Teaching controls">
      {demonstrating && <span role="status">Demonstration · No credit</span>}
      {!demonstrating && move('demonstrate', 'Demonstrate')}
      {demonstrating && move('your-turn', 'Your turn')}
      {demonstrating && move('clear', 'Clear')}
      {moves.includes('watch') && <Button density="compact" variant="secondary" aria-pressed={watching}
        onClick={() => watch(value => !value)}>{watching ? 'Stop watching' : 'Watch'}</Button>}
      {demonstrating && !active && teaching.participant && snapshot.local && snapshot.canDirect &&
        <Button density="compact" disabled={busy} onClick={() => send.current?.('takeover')}>Take my turn</Button>}
    </nav>}
    <provider.Lesson view={activity} draft={localDraft} draftKey={JSON.stringify([sessionId, slotId, snapshot.participantId])} sendingPreview={sendingPreview} teaching={teaching} watching={watching}
      preview={active && teaching ? input => send.current?.('activity', input) : undefined} name={name} busy={busy} presentationHost={setCueHost}
      paused={state === 'paused'} presenting={Boolean(snapshot.presentation)} narrating={voice}
      contribute={(input, { withdraw = false } = {}) => send.current?.('contribute', input, {
        slotId, contributionToken: activity.contributionToken, withdraw,
      })}
      refresh={active ? () => send.current?.('refresh') : undefined}
      direct={active ? input => handle.current && provider.dispatch(handle.current, input) : undefined}
      finish={() => send.current?.('finish')} />
  </Suspense>;
}

function Overlay({ live, dismiss, cueHost, setOverlayHost }) {
  const [closed, setClosed] = useState(false);
  const close = dismiss ?? (() => setClosed(true));
  const overlay = closed ? null : <Sheet open placement="fullscreen" title={live.args.text || 'Lesson clip'} onClose={close}>
    <div className="instruct-overlay">
      <div ref={setOverlayHost} />
      <ClipPlayer args={live.args} />
      <Button density="compact" onClick={close}>Dismiss clip</Button>
    </div>
  </Sheet>;
  return cueHost ? createPortal(overlay, cueHost) : overlay;
}

function CueControls({ snapshot, busy, send, findClips, cueHost, setPreviewing }) {
  const { presentation, cues, cursor, next, targets = [] } = snapshot;
  const { index, preview, inspect } = usePresentationPreview(cues, cursor.cue, (_cue, i) => i);
  const [privateIndex, setPrivate] = useState(null);
  useLayoutEffect(() => {
    setPreviewing(privateIndex !== null);
    return () => setPreviewing(false);
  }, [privateIndex, setPreviewing]);
  const [screen, choose] = useState(null);
  const [confirm, ask] = useState(null);
  const clip = preview?.operation === 'clip';
  const external = clip && wholeClip(preview.args);
  const requested = screen ?? (preview?.display === 'screen' ? targets[0]?.id : null);
  const target = external && targets.find(item => item.id === requested);
  const label = cue => cue.args?.text || cue.operation;
  const active = presentation && presentation.status !== 'failed';
  function present() {
    if (confirm && confirm !== target?.id) return;
    setPrivate(null);
    ask(null);
    send.current?.('present', { index, target: target?.id ?? 'overlay' });
  }
  const controls = <section aria-label="Instructor cues">
    <PresentationControls live={{
      now: <strong>Now · {snapshot.cue}</strong>,
      next: next && { label: 'Next', disabled: busy || Boolean(presentation) || snapshot.activity?.blocksNavigation },
    }} onCommand={() => send.current?.('next')}
      preview={<>
        {next && <span>Next · {next}</span>}
        <label>Inspect cue<Select density="compact" value={index} onChange={event => {
          inspect(Number(event.target.value)); setPrivate(null); choose(null);
        }}>
          {cues.map((item, i) => <option key={i} value={i}>{i + 1} · {label(item)}</option>)}
        </Select></label>
        {preview?.privateNotes && <p>Private notes · {preview.privateNotes}</p>}
        {clip && <>
          <label>Present on<Select density="compact" disabled={busy || Boolean(active)} value={target?.id ?? 'overlay'}
            onChange={event => choose(event.target.value)}>
            <option value="overlay">In-app overlay</option>
            {targets.map(item => <option key={item.id} disabled={!external} value={item.id}>{item.name}</option>)}
          </Select></label>
          {!external && targets.length > 0 && <span>Second screens play the full clip once at normal speed with original audio.</span>}
          <nav aria-label="Clip controls">
            <Button density="compact" variant="secondary" onClick={() => setPrivate(privateIndex === index ? null : index)}>
              {privateIndex === index ? 'Close preview' : 'Preview privately'}
            </Button>
            <Button density="compact" disabled={busy || Boolean(active)} onClick={() => target ? ask(target.id) : present()}>Present clip</Button>
          </nav>
          {privateIndex === index && <PrivatePreview args={preview.args} findClips={findClips} />}
          <ConfirmModal opened={Boolean(confirm)} onClose={() => ask(null)} onConfirm={present}
            title="Change the screen?" message={'Replace what is on ' + target?.name + ' with ' + label(preview) + '?'}
            confirmLabel="Present on screen" confirmDisabled={busy || target?.id !== confirm} />
        </>}
        {presentation && !presentation.args && <>
          {presentation.status === 'pending' ? <p role="status">Waiting for the screen…</p> : presentation.status === 'failed'
            ? <p role="alert">{presentation.code === 'IN_CALL' ? 'That screen is in a call.' : 'Clip unavailable.'} Try the overlay, choose a second screen or continue by voice.</p>
            : <p role="status">{presentation.status === 'on' ? 'Confirmed on screen.' : 'Sent. Playback unconfirmed.'} Waiting for instructor.</p>}
          <Button density="compact" onClick={() => send.current?.('dismiss')} disabled={busy && presentation.status !== 'pending'}>
            {presentation.status === 'pending' ? 'Stop' : presentation.status === 'failed' ? 'Continue lesson' : 'Dismiss clip'}
          </Button>
        </>}
      </>} />
  </section>;
  // A native reference dialog owns focus. Move the controls there while
  // keeping both the inspected cue and the provider viewport in place.
  return cueHost ? createPortal(<div className="instruct-overview instruct-library">{controls}</div>, cueHost) : controls;
}
