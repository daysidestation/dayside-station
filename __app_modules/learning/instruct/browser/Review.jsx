import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, useKeyedSubmission } from '@/lib/ui';
import { Identity, Status } from './Progress.jsx';
import { SchoolRead } from './SchoolRead.jsx';
import { instructLocation } from './teacherLocation.js';

const reasons = {
  waiting: 'Waiting for evidence', missing: 'Missing evidence', disputed: 'Disputed result',
  regrade: 'Grade changed', limit: 'Attempt limit reached', retry: 'Try again',
  held: 'Waiting for another attempt', elapsed: 'Date passed', substitute: 'Check equivalent work',
};
const actions = {
  complete: 'Confirm completion', attended: 'Confirm attendance', advance: 'Advance by decision',
  elapsed: 'Advance calendar', missing: 'Flag missing evidence', hold: 'Keep pending',
  accept: 'Accept verified result', acknowledge: 'Keep recorded progress',
};

export function Review({ api, deny }) {
  return <SchoolRead load={api.reviews} onDenied={deny} label="Activity reviews">{data =>
    <Queue initial={data.items} api={api} deny={deny} />}</SchoolRead>;
}

function Queue({ initial, api, deny }) {
  const location = useLocation();
  const [items, setItems] = useState(initial);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const current = useRef(null);
  const heading = useRef(null);
  const { run, pending } = useKeyedSubmission();
  useLayoutEffect(() => () => current.current?.abort(), []);
  function submit(item, action) {
    return run('review', async () => {
      setError('');
      setMessage('');
      const { signal } = current.current = new AbortController();
      try {
        if (item) {
          const { runId, key, slotId, stepKey, revision } = item;
          const result = await api.resolveReview({ runId, key, slotId, stepKey, expectedRevision: revision, action }, signal);
          if (signal.aborted) return;
          if (result === null) return deny();
          if (result.error) return setError(result.error);
        }
        const data = await api.reviews(signal);
        if (signal.aborted) return;
        if (data === null) return deny();
        setItems(data.items);
        setMessage(item ? 'Decision saved.' : 'Reviews refreshed.');
        heading.current?.focus();
      } catch {
        if (!signal.aborted) setError('Could not confirm the latest changes. Refresh reviews before trying again.');
      }
    });
  }
  return <section aria-label="Activity reviews" className="instruct-library">
    <div className="instruct-line">
      <h3 ref={heading} tabIndex={-1}>Activity reviews</h3>
      <Button density="compact" variant="secondary" disabled={pending.size > 0} onClick={() => submit()}>Refresh reviews</Button>
    </div>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!items.length ? <p>No activities awaiting review.</p> : <ul>{items.map(item =>
      <li key={item.key + '/' + item.stepKey}>
        <div className="instruct-line">
          <Identity id={item.participantId} name={item.name} />
          <Status state="incomplete">{reasons[item.reason]}</Status>
        </div>
        <Link state={location.state} to={instructLocation(location, { view: 'schedule', participantId: item.participantId,
          runId: item.runId, assignmentId: item.key })}>
          {item.title} · {item.effectiveDate || 'Step ' + item.position}{item.makeup && ' · Make-up'}
        </Link>
        <strong>{item.activity}</strong>
        <p>Advance on {item.policy}</p>
        {item.reason === 'regrade' && <p>Review the revised result in the original activity. Previous decisions are preserved.</p>}
        {item.reason === 'substitute' && <p>Accept only if the substitution meets the original requirement.</p>}
        {['instructor', 'calendar'].includes(item.policy) && <p>Advancing gives no performance credit.</p>}
        <nav aria-label={'Review ' + item.activity + ' for ' + item.name}>
          {item.actions.map(action => <Button key={action} density="compact"
            variant={['missing', 'hold'].includes(action) ? 'secondary' : 'primary'}
            disabled={pending.size > 0 || !!error} onClick={() => submit(item, action)}>{actions[action]}</Button>)}
        </nav>
      </li>)}</ul>}
  </section>;
}
