import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, FieldRow, Select, useKeyedSubmission } from '@/lib/ui';
import { choices, forecast } from '../portable/term.mjs';
import { addDays } from '../../../../__capabilities/series-planning/portable/planner.mjs';
import { SchoolRead } from './SchoolRead.jsx';
import { AssignmentsShape, EnrollmentShape } from './shapes.jsx';
import { Identity, Status } from './Progress.jsx';
import { instructLocation } from './teacherLocation.js';

const labels = {
  elapsed: 'Date passed', skipped: 'Skipped', absent: 'Missed', window: 'Scheduled', prerequisite: 'Waiting for prerequisite',
  previous: 'Waiting for earlier work', choice: 'Choice needed', collision: 'Date conflict',
  end: 'End of program', unavailable: 'Material unavailable', launched: 'Launched', completed: 'Complete', ready: 'Ready',
};
const when = item => item.effectiveDate ?? 'Step ' + item.position;
const describe = config => config.instructions || config.material?.id || 'Activity';

export function AssignmentList({ api, participantId, deny }) {
  const location = useLocation();
  const load = useCallback(async signal => {
    const value = await api.assignments(participantId, signal);
    if (value && value.participantId !== participantId) throw new Error('Learner changed');
    return value;
  }, [api, participantId]);
  return <div className="instruct-assignment-list">
    <div className="ds-slot__held" aria-hidden="true"><AssignmentsShape /></div>
    <div className="instruct-assignment-list__answer">
      <SchoolRead componentId="Enrollment.AssignmentList" regionId="content" load={load} onDenied={deny}
        label="Assignments" placeholder={AssignmentsShape} isEmpty={data => !data.assignments.length}>
        {({ assignments }) => assignments.length > 0 && <section aria-label="Instruct assignments">
          <h3>Instruct assignments</h3>
          <ul>{assignments.map(entry => <li key={entry.key}>
            <Link state={location.state} to={instructLocation(location, { view: 'schedule', participantId,
              runId: entry.runId, assignmentId: entry.key })}>
              {entry.title} · {when(entry)} · {labels[entry.state]}
            </Link>
          </li>)}</ul>
        </section>}
      </SchoolRead>
    </div>
  </div>;
}

export function Enrollment(props) {
  const { api, deny } = props;
  return <SchoolRead componentId="Enrollment" regionId="Enrollment" load={api.enrollments} label="Enrollments" placeholder={EnrollmentShape} onDenied={deny}>{data =>
    <Manage {...props} initial={data} />}</SchoolRead>;
}

function Manage({ api, programs, preview, adopted, deny, initial }) {
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  const [{ learners, runs }, setData] = useState(initial);
  const [selected, setSelected] = useState(query.get('runId'));
  const [person, setPerson] = useState(query.get('participantId'));
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const current = useRef(null);
  useLayoutEffect(() => () => current.current?.abort(), []);
  const { pending, run } = useKeyedSubmission();
  const participant = learners.find(item => item.id === person) ?? learners[0];
  const options = runs.filter(item => item.participantId === participant?.id);
  const active = options.find(item => item.runId === selected) ?? options[0];
  const definition = programs.find(row => row.id === active?.ref.id)?.versions.find(row => row.revision === active.ref.revision);
  function submit(action, body) {
    return run('change', async () => {
      setError('');
      setMessage('');
      const { signal } = current.current = new AbortController();
      try {
        const result = action && await api.enrollmentAction(action, body, signal);
        if (signal.aborted) return;
        if (result === null) return deny();
        if (result?.error) return setError(result.error);
        const data = await api.enrollments(signal);
        if (signal.aborted) return;
        if (data === null) return deny();
        setData(data);
        if (result) setSelected(result.runId);
        setMessage(({ enroll: 'Learner enrolled.', launch: 'Lesson launched. Selections are fixed.',
          adjust: 'Choice logged separately.', release: 'Assignment released.', edit: 'Schedule updated.' })[action] ?? 'Schedule refreshed.');
      } catch {
        if (!signal.aborted) setError('Could not confirm changes. Refresh the schedule before trying again.');
      }
    });
  }
  return <section className="instruct-library instruct-schedule" aria-label="Enrollments">
    <h3>Enrollments</h3>
    {participant ? <fieldset disabled={pending.size > 0}>
      <FieldRow>
        <label>Learner<Select density="compact" value={participant.id} onChange={event => {
          setPerson(event.target.value); setSelected(null); setMessage(''); setError('');
        }}>{learners.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select></label>
        {options.length > 0 && <label>Enrollment<Select density="compact" value={active.runId} onChange={event => {
          setSelected(event.target.value); setMessage(''); setError('');
        }}>{options.map(item => <option key={item.runId} value={item.runId}>
          {item.title} · Revision {item.ref.revision} · {when(item.entries[0])}
        </option>)}</Select></label>}
      </FieldRow>
      <nav>
        {preview && (adopted ? <Button density="compact" onClick={() => submit('enroll', {
          participantId: participant.id, ref: preview.ref, term: preview.term,
        })}>Enroll learner</Button> : <p>Adopt this revision in Library before enrolling a learner.</p>)}
        <Button density="compact" variant="secondary" onClick={() => submit()}>Refresh schedule</Button>
      </nav>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {active && definition ? <>
        <Identity {...participant} />
        <h3>{active.title} · Revision {active.ref.revision}</h3>
        <p>Selections use confirmed progress. Unfinished work stays open after the last date.</p>
        {active.entries.map(item => <Opportunity key={item.key + '/' + active.revision} {...{ item, definition, submit, active }}
          linked={item.key === query.get('assignmentId')} />)}
        {active.unallocated?.length > 0 && <details className="instruct-opportunity">
          <summary>Review unscheduled lessons ({active.unallocated.length})</summary>
          <p>These lessons have no date or step. Restore a skipped opportunity or plan a follow-up term.</p>
          {active.unallocated.map(({ planId, title }) => {
            const plan = (definition.plans ?? [definition]).find(value => value.id === planId);
            return <div key={planId}>
              <h4>{title}</h4>
              {plan?.activities.map(activity => <p key={activity.slotId}>
                {activity.section || describe(activity.config)} · Advance on {activity.progression ?? 'completion'}
              </p>)}
            </div>;
          })}
        </details>}
      </> : <p>{active ? 'Reload to see this revision.' : 'No enrollments yet. Preview an adopted revision to enroll.'}</p>}
    </fieldset> : <p>No School learners available.</p>}
  </section>;
}

function Opportunity({ item, active, definition, submit, linked }) {
  const location = useLocation();
  const anchor = useRef(null);
  useLayoutEffect(() => { if (linked) anchor.current?.focus(); }, [linked]);
  const { runId, revision: expectedRevision, term } = active;
  const { key, reason, state, rows } = item;
  const target = { runId, key, expectedRevision };
  const plan = (definition.plans ?? [definition]).find(value => value.id === item.planId);
  const original = term.exceptions.find(value => value.key === key) ?? { key };
  const fixed = ['launched', 'completed'].includes(state) || reason === 'unavailable';
  const canReschedule = !fixed && !item.makeup;
  const edit = (change, scope = 'one') => submit('edit', { ...target, scope, edit: change });
  return <details className="instruct-opportunity" open={linked || undefined}>
    <summary ref={anchor}>{when(item)} · {item.title || 'Opportunity'} <Status
      state={state === 'completed' ? 'complete' : state !== 'waiting' ? 'incomplete' : ''}>{labels[reason || state]}</Status></summary>
    {item.makeup && <p>Make-up</p>}
    {item.originalDate !== item.effectiveDate && <p>Originally {item.originalDate}</p>}
    {rows.map(row => {
      const activity = plan?.activities.find(value => value.slotId === row.slotId);
      return <div key={row.slotId}>
        <p>{activity?.section || 'Activity'} · {row.config ? describe(row.config) :
          ({ omit: 'Omitted', exhausted: 'End of sequence', elapsed: 'Elapsed' })[row.reason] ?? 'Choice needed'}
          {row.reason === 'adjusted' && ' · Logged adjustment'}</p>
        {activity && Number.isInteger(row.successor) && <Button density="compact" variant="secondary"
          onClick={() => submit('adjust', { ...target, slotId: row.slotId, input: row.successor })}>
          Switch to {describe(choices(activity)[row.successor])}
        </Button>}
        {activity && ((state !== 'completed' && !row.config && ['request', 'hold'].includes(row.reason)) || canReschedule) && <Choice {...{ row, activity }} apply={input => {
          if (fixed) return submit('adjust', { ...target, slotId: row.slotId, input });
          const cells = (original.cells ?? []).filter(cell => cell.slotId !== row.slotId);
          cells.push({ slotId: row.slotId, planId: item.planId, kind: 'once', input });
          return edit({ ...original, cells });
        }} />}
      </div>;
    })}
    <nav>
      {item.assignmentId && ['ready', 'launched'].includes(state) && <Link state={location.state}
        to={instructLocation(location, { view: 'live', lesson: null, liveAssignment: item.assignmentId })}>Open in Lessons</Link>}
      {state === 'ready' && <Button density="compact" onClick={() => submit('launch', target)}>Launch lesson</Button>}
      {reason === 'window' && <Button density="compact" onClick={() => submit('release', target)}>Release early</Button>}
      {canReschedule && <Button density="compact" variant="secondary" onClick={() => edit({ ...original,
        ...(reason === 'absent' ? { absent: false } : { skipped: reason !== 'skipped' }),
      })}>{['skipped', 'absent'].includes(reason) ? 'Restore' : 'Skip'}</Button>}
      {canReschedule && state === 'ready' && item.originalDate && <Button density="compact" variant="secondary"
        onClick={() => edit({ ...original, absent: true })}>Mark missed</Button>}
    </nav>
    {canReschedule && item.originalDate && reason !== 'skipped' &&
      <Move {...{ active, item, original, definition, edit }} />}
  </details>;
}

function Choice({ row, activity, apply }) {
  const [input, setInput] = useState(row.selection ?? 0);
  return <FieldRow>
    <label>Published choice<Select density="compact" value={input} onChange={event => setInput(Number(event.target.value))}>
      {choices(activity).map((config, i) => <option key={i} value={i}>{describe(config)}</option>)}
    </Select></label>
    <Button density="compact" variant="secondary" onClick={() => apply(input)}>Use choice</Button>
  </FieldRow>;
}

function Move({ item, active, original, definition, edit }) {
  const [move, setMove] = useState('');
  const [scope, setScope] = useState(item.reason === 'absent' ? 'makeup' : 'one');
  const change = scope === 'one' ? { ...original, move } : { key: item.key, move };
  let preview;
  if (move) {
    const { term, entries, runId } = active;
    const edits = new Map(term.exceptions.map(value => [value.key, value]));
    if (scope === 'future') {
      const delta = (Date.parse(move) - Date.parse(item.effectiveDate)) / 86400000;
      for (const target of entries.slice(entries.indexOf(item))) edits.set(target.key, { ...edits.get(target.key),
        key: target.key, move: addDays(target.effectiveDate, delta) });
    } else edits.set(item.key, scope === 'one' ? change : { ...original, absent: false, move });
    try {
      const result = forecast(definition.plans ?? [definition], { ...term, exceptions: [...edits.values()] }, { runId, now: 0 });
      preview = result.occurrences.flatMap((row, index) => {
        const before = entries[index];
        return row.key !== before.key || row.effectiveDate !== before.effectiveDate || row.planId !== before.planId || row.collision ?
          [when(before) + ' → ' + when(row) + (row.collision ? ' · Date conflict' : '')] : [];
      });
    } catch { preview = null; }
  }
  return <>
    <FieldRow>
      <label>{scope === 'makeup' ? 'Make-up date' : 'New date'}<input type="date" className="ds-input"
        value={move} onChange={event => setMove(event.target.value)} /></label>
      {scope !== 'makeup' && <label>Apply to<Select density="compact" value={scope} onChange={event => setScope(event.target.value)}>
        <option value="one">This lesson</option><option value="future">This and later lessons</option>
      </Select></label>}
    </FieldRow>
    {preview === null && <p role="alert">Check the date and any choices tied to this lesson.</p>}
    {preview && <>
      <p>{preview.join(' · ')}</p>
      <Button density="compact" variant="secondary" onClick={() => edit(change, scope)}>
        {scope === 'makeup' ? 'Schedule make-up' : 'Save dates'}
      </Button>
    </>}
  </>;
}
