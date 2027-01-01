import { MediaControls } from './MediaControls.jsx';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button, ErrorState } from '@/lib/ui';
import { Waiting } from './SchoolRead.jsx';
import { AssignmentsShape } from './shapes.jsx';
import { subscribeToken } from '@/lib/auth.js';
import { readAccessSession } from '@/modules/Auth/browserEnrollment.js';
import { scopedSessionKey } from '@/modules/Auth/useAccessSession.js';
import { ParticipantAssignments } from './Live.jsx';
import { Identity, Status } from './Progress.jsx';

const hosts = { school: 'School', piano: 'Piano', fitness: 'Fitness' };
const results = { accept: 'Guidance accepted.', decline: 'Guidance declined.', stop: 'Guidance stopped.',
  stale: 'Guidance changed. Check the current approval.' };
const transitions = { ready: 'start', active: 'pause', paused: 'resume' };

export function NativeAssignments({ host, learner, api }) {
  const [attempt, retry] = useState(0);
  const [view, setView] = useState({});
  const connection = useRef();
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    const controller = new AbortController();
    let identity, ws, timeout, timer, checking;
    const close = () => {
      controller.abort();
      clearTimeout(timeout);
      clearInterval(timer);
      ws?.close();
      connection.current = null;
    };
    const unavailable = () => {
      if (controller.signal.aborted) return;
      close();
      setView({ failed: true });
    };
    const deadline = () => {
      clearTimeout(timeout);
      timeout = setTimeout(unavailable, 15000);
    };
    const send = () => ws.send(JSON.stringify({ type: 'assignments', host, participantId: learner }));
    async function check() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        // A picked profile has no session to follow.
        if (!learner) {
          const response = await readAccessSession(controller.signal);
          const session = response.ok && await response.json();
          if (controller.signal.aborted) return;
          if (!session?.accountId || !session.personId || !session.householdId || !session.sessionId) return unavailable();
          const key = scopedSessionKey(session);
          if (identity && key !== identity) return unavailable();
          identity = key;
          if (session.apps?.includes('admin')) {
            if (ws) return unavailable();
            clearTimeout(timeout);
            return setView({ admin: true });
          }
        }
        if (ws) {
          if (ws.readyState === 1) send();
          return;
        }
        ws = connection.current = api.participantSocket();
        ws.onopen = send;
        ws.onclose = ws.onerror = unavailable;
        ws.onmessage = event => {
          if (controller.signal.aborted) return;
          let next;
          try { next = JSON.parse(event.data); } catch { return unavailable(); }
          if (next?.type === 'withdrawal' && ['stale', 'stop'].includes(next.decision)) {
            setView(previous => ({ message: results[next.decision], withdrawal: true, assignments: previous.assignments.map(item => ({
              ...item, guidance: item.guidance.filter(offer => offer.token !== next.token),
            })) }));
            return;
          }
          if (next?.type !== 'assignments' || !Array.isArray(next.assignments)) return unavailable();
          deadline();
          if (next.decision) setPending(false);
          setView(previous => ({ assignments: next.assignments,
            message: previous.withdrawal ? previous.message : results[next.decision] }));
        };
        timer = setInterval(check, 5000);
      } catch { unavailable(); }
      finally { checking = false; }
    }
    setView({});
    setPending(false);
    deadline();
    void check();
    const unsubscribe = subscribeToken(unavailable);
    window.addEventListener('focus', check);
    window.addEventListener('pagehide', unavailable);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', check);
      window.removeEventListener('pagehide', unavailable);
      close();
    };
  }, [api, attempt, host, learner]);

  function decide(type, token) {
    if ((type !== 'stop' && pending) || connection.current?.readyState !== 1) return;
    if (type !== 'stop') setPending(true);
    connection.current.send(JSON.stringify({ type, token }));
  }

  if (view.admin) return <ParticipantAssignments api={api} host={host} />;
  if (view.failed) return <ErrorState title="Assignments unavailable"
    detail={learner ? 'Check that this screen is on the home network.' : 'Check your connection and sign in with your own authorized account.'}
    retryLabel="Try again" onRetry={() => retry(value => value + 1)} />;
  if (!view.assignments) return <section className="instruct-overview"><Waiting componentId="NativeAssignments" regionId="Assignments" label="my assignments" placeholder={AssignmentsShape} /></section>;
  return <section className="instruct-overview">
    <h3>{hosts[host]} assignments</h3>
    <p role="status">{view.message}</p>
    {!view.assignments.length ? <p>{learner ? 'No lessons waiting.' : 'No released assignments for this account.'}</p> :
      <ul className="instruct-relationships">{view.assignments.map(item =>
        <li key={item.assignmentId}>
          <div className="instruct-line">
            <strong>{item.title}</strong>
            <span>{item.effectiveDate || 'Step ' + item.position}</span>
            <Status state={item.state === 'active' ? 'complete' : 'incomplete'}>{item.state}</Status>
          </div>
          {item.guardianPresent && <p role="status">Guardian present</p>}
          {item.instructions && <p>{item.instructions}</p>}
          {item.media && <MediaControls api={api} key={item.media} token={item.media} coach={host === 'fitness'} />}
          {item.guidance.map((offer, index) => <section key={index} aria-label={'Guidance from ' + offer.instructor}>
            <div className="instruct-line">
              <Identity id={offer.instructorId} name={offer.instructor} />
              {offer.approved && <span role="status">{offer.directorPresent ? 'Guest director connected' : 'Guest director disconnected'}</span>}
            </div>
            {offer.approved ? <Button variant="secondary"
              onClick={() => decide('stop', offer.token)}>Stop guidance</Button> : <>
              <p>{offer.condition === 'per-action' ? 'Allow one action to ' + transitions[item.state] + ' this lesson?'
                : 'Allow this instructor to start, pause and resume this lesson for up to two minutes?'}</p>
              <div className="instruct-line">
                <Button disabled={pending} onClick={() => decide('accept', offer.token)}>
                  {offer.condition === 'participant-initiated' ? 'Invite instructor' : 'Accept guidance'}
                </Button>
                <Button variant="secondary" disabled={pending} onClick={() => decide('decline', offer.token)}>Decline</Button>
              </div>
            </>}
          </section>)}
        </li>)}</ul>}
  </section>;
}
