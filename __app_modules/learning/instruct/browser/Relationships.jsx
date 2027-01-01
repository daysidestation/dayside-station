import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@/lib/ui';
import { Identity, Status } from './Progress.jsx';
import { instructLocation } from './teacherLocation.js';

const language = {
  standing: 'Standing', notify: 'With notice', scheduled: 'Scheduled',
  'accepted-session': 'By acceptance', 'participant-initiated': 'Learner invites', 'per-action': 'One action at a time',
};
const prompts = { ready: 'start', active: 'pause', paused: 'resume' };

const labels = {
  identify: 'Learner', enrollment: 'Enrollment', schedule: 'Schedule', progress: 'Progress',
  dropIn: 'Automatic connection for eligible calls', grade: 'Grading eligibility', activity: 'Lesson status', direct: 'Direction',
};
// What still holds after a change that did not go through.
const unchanged = {
  revoke: 'Access was NOT revoked. It is still active. Tap Confirm revoke to try again.',
  stop: 'Access was NOT stopped. It is still active. Tap Stop access to try again.',
};
const notGiven = 'Permission was not given. Nothing changed. Try again.';
const describe = action => labels[action] || action.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase());

export function Relationships({ api, participantId, instructors = [] }) {
  const [view, setView] = useState({});
  const [message, setMessage] = useState({});
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      const pending = ++generation.current;
      try {
        const result = await api.relationships(participantId, controller.signal);
        if (pending !== generation.current) return;
        setView(result === null ? { denied: true } : { ...result, snapshot: pending });
      } catch {
        // Keep the last known list on screen: a row may hold an armed confirm step.
        if (pending === generation.current) setView(previous => previous.relationships ? { ...previous, stale: true } : { failed: true });
      }
    }
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { generation.current++; clearInterval(timer); controller.abort(); };
  }, [api, participantId]);

  async function change(row, decision, token) {
    setBusy(true);
    setMessage({});
    const grantId = row.id;
    const refused = detail => setMessage({ alert: true, text: (unchanged[decision] || notGiven) + (detail ? ' ' + detail : '') });
    try {
      let result;
      try {
        result = decision === 'revoke' ? await api.revoke({ grantId })
          : await api.consent({ grantId, sessionId: row.sessionId, decision, token });
      } catch {
        return refused('The request did not reach the server.');
      }
      const pending = ++generation.current;
      if (!result) return setView({ denied: true });
      if (result.error) return refused(result.error);
      setMessage({ text: decision === 'revoke' ? 'Access revoked.' : decision === 'stop' ? 'Access stopped.' : 'Permission granted for this lesson.' });
      try {
        const updated = await api.relationships(participantId);
        if (pending === generation.current) setView(updated ? { ...updated, snapshot: pending } : { denied: true });
      } catch {
        if (pending === generation.current) setView(previous => previous.relationships ? { ...previous, stale: true } : { failed: true });
      }
    } finally {
      setBusy(false);
    }
  }

  if (view.denied) return <p role="status">Guardian oversight requires separate access.</p>;
  return <section className="instruct-relationships" aria-label="Guardian oversight">
    <h3>Guardian oversight</h3>
    {view.failed ? <p role="alert">Access details are unavailable. Retrying…</p>
      : !view.relationships ? <p role="status">Checking access…</p>
        : !view.relationships.length ? <p>No instructional relationships.</p>
          : <ul>{view.relationships.map(row => <Relationship key={row.id + ':' + row.sessionId}
            snapshot={view.snapshot} {...{ api, row, busy, change, instructors, generation }} />)}</ul>}
    {view.stale && <p role="status">Access details could not be refreshed. Showing the last known list. Retrying…</p>}
    {message.alert ? <p role="alert">{message.text}</p> : <p role="status">{message.text}</p>}
    <Link to="/admin/access">Manage policies in Admin Access</Link>
  </section>;
}

function Relationship({ api, row, busy, change, instructors, generation, snapshot }) {
  const location = useLocation();
  const [confirm, setConfirm] = useState(false);
  const [connection, setConnection] = useState({});
  const [presence, setPresence] = useState();
  const { sessionId, canAccept, condition, actions, personId, active, state } = row;
  const direction = actions.includes('direct');
  const notified = connection.notices?.includes(personId);
  const approved = notified || row.observationApproved || row.directionApproved;
  const needsApproval = direction ? !row.directionApproved : !row.observationApproved;
  // A socket update supersedes reads already in flight. The next fresh
  // overview can also see an approval given on another participant endpoint.
  const directorPresent = presence && presence.after >= snapshot ? presence.connected : row.directorPresent;
  const instructor = instructors?.find(person => person.id === personId);
  const name = row.name || instructor?.name || (personId.length < 24
    ? personId.replace(/[-_.]/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase()) : 'Designated instructor');
  const denied = row.effect === 'deny';
  const status = !active ? 'Outside window' : denied ? 'Denied' : row.directionApproved ? 'Accepted'
    : row.observationApproved ? 'Observation allowed'
    : row.effective.length ? 'Active' : canAccept ? 'Awaiting permission' : 'Inactive';
  const initiate = condition === 'participant-initiated';
  useEffect(() => {
    if (!canAccept || row.unsupportedObservation) return;
    setPresence(undefined);
    const update = connected => setPresence({ connected, after: generation.current });
    const socket = api.lessonSocket();
    let mounted = true;
    const attend = () => socket.send(JSON.stringify({ type: 'attend', sessionId, grantId: row.id }));
    socket.onopen = attend;
    socket.onmessage = event => {
      const value = JSON.parse(event.data);
      if (!mounted || value.sessionId !== sessionId) return;
      if (value.type === 'attending') setConnection(value);
      if (value.type === 'presence') update(value.directorPresent);
      if (value.type === 'withdrawn') { setConnection({}); update(false); }
    };
    socket.onclose = () => {
      if (mounted) { update(false); setConnection({ lost: true }); }
    };
    const timer = setInterval(() => { if (socket.readyState === 1) attend(); }, 5000);
    return () => { mounted = false; clearInterval(timer); socket.close(); };
  }, [api, canAccept, sessionId, row.id, row.unsupportedObservation, generation]);

  return <li>
    <div className="instruct-line">
      <Identity id={row.instructorId || instructor?.id || personId} name={name} />
      <Status state={denied ? 'paused' : row.effective.length ? 'complete' : 'incomplete'}>{status}</Status>
    </div>
    <div className="instruct-line">
      <strong>{row.title || (row.discipline === 'instruct' ? 'Prompt lesson' : row.discipline)}</strong>
      <span>{language[condition]}</span>
    </div>
    <div className="instruct-permissions" aria-label={denied ? 'Restrictions' : 'Effective permissions'}>
      {(denied ? actions : row.effective).map(action => <span key={action}>{describe(action)}</span>)}
    </div>
    {state && <div className="instruct-line">
      <Link to={instructLocation(location, { view: 'live', lesson: sessionId })}>Join lesson</Link>
      <span role="status"><Status state={state === 'active' ? 'complete' : state}>{state}</Status></span>
    </div>}
    {row.calling && <p role="status">{name} is in a lesson call.</p>}
    {direction && row.directionApproved && <p role="status">
      <Status state={directorPresent ? 'complete' : 'paused'}>
        {directorPresent ? 'Guest director connected' : 'Guest director disconnected'}
      </Status>
    </p>}
    {row.unsupportedObservation && <p>One-time observation isn’t supported.</p>}
    <details>
      <summary>Grant details</summary>
      <p>{actions.map(describe).join(' · ')}</p>
      <p>{new Date(row.startsAt).toLocaleString()} – {new Date(row.expiresAt).toLocaleString()}</p>
      <p>{personId} · {row.resourceId} · {row.id}</p>
    </details>
    {notified && <p role="status">{name} can now see your lesson status.</p>}
    {connection.lost && <p role="alert">Connection lost. Reopen this learner to allow access.</p>}
    {canAccept && !row.unsupportedObservation && needsApproval && connection.token && (condition !== 'notify' || direction) && <>
      <p>{name} can {direction ? 'guide this lesson' : 'see lesson status'} for up to two minutes while you stay here.
        Camera, microphone and screen stay off.</p>
      <div className="instruct-line">
        <Button density="compact" disabled={busy || connection.state !== state} onClick={() => change(row, initiate ? 'initiate' : 'accept', connection.token)}>
          {initiate ? 'Invite instructor' : condition === 'per-action' ? 'Allow ' + prompts[state] + ' once'
            : direction ? 'Allow direction' : 'Allow observation'}
        </Button>
        <Button density="compact" variant="secondary" disabled={busy} onClick={() => change(row, 'stop')}>Decline</Button>
      </div>
    </>}
    <div className="instruct-line">
      {(approved || row.calling) && row.canStop && <Button density="compact" variant="secondary" disabled={busy} onClick={() => change(row, 'stop')}>Stop access</Button>}
      {row.canRevoke && (confirm ? <>
        <Button density="compact" disabled={busy} onClick={() => change(row, 'revoke')}>Confirm revoke</Button>
        <Button density="compact" variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>Cancel</Button>
      </> : <Button density="compact" variant="secondary" disabled={busy} onClick={() => setConfirm(true)}>Revoke access</Button>)}
    </div>
  </li>;
}
