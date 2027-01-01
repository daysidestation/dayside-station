import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, EmptyState, FieldRow, Select, useKeyedSubmission } from '@/lib/ui';
import { MAX_OCCURRENCES, WEEKDAYS } from '../../../../__capabilities/series-planning/portable/planner.mjs';
import { choices, forecast } from '../portable/term.mjs';
import { ReadingPosition, SchoolRead } from './SchoolRead.jsx';
import { ScheduleShape } from './shapes.jsx';
import { instructLocation, teacherLink } from './teacherLocation.js';
import { Enrollment } from './Enrollment.jsx';
import { Status } from './Progress.jsx';

const reasons = {
  once: 'One time', carry: 'Carry forward', absent: 'Absent', omit: 'Omitted', request: 'Choice needed',
  next: 'Next in order', repeat: 'Repeat', rotate: 'Rotate', hold: 'Hold previous', exhausted: 'End of sequence',
  elapsed: 'Already elapsed', missing: 'Missing choice', unavailable: 'Unavailable',
};
const heading = item => item.effectiveDate ?? 'Step ' + item.position;

export function Schedule({ api }) {
  const location = useLocation();
  const load = useCallback(signal => api.library(signal), [api]);
  return <SchoolRead componentId="Schedule" regionId="Schedule" load={load} label="Schedule" placeholder={ScheduleShape}>{({ programs, materials }, deny) => {
    const published = programs.filter(row => !row.retired).flatMap(row =>
      row.versions.slice().reverse().map(value => ({ value, adopted: row.adoptedRevision === value.revision })));
    return <ReadingPosition>
      <header>
        <h2 tabIndex={-1}>Schedule</h2>
        <Link to={instructLocation(location, { view: 'library' })} state={location.state}>Library</Link>
        <Link state={location.state} to={teacherLink(location, { section: 'operations' })}>School calendar and days off</Link>
      </header>
      {published.length ? <Term {...{ published, materials, programs, api, deny }} /> : <>
        <EmptyState title="No published lessons or programs" hint="Publish a revision in Library to preview its schedule." /><Enrollment {...{ programs, api, deny }} /></>}
    </ReadingPosition>;
  }}</SchoolRead>;
}

function Term({ published, materials, programs, api, deny }) {
  const [index, setIndex] = useState(0);
  const { value } = published[index];
  const [planId, setPlan] = useState('');
  const [kind, setKind] = useState('weekly');
  const [weekday, setWeekday] = useState('monday');
  const [from, setFrom] = useState('');
  const [dates, setDates] = useState(['']);
  const [count, setCount] = useState('12');
  const [timezone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [rollover, setTime] = useState('03:00');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const current = useRef(null);
  const { run, pending } = useKeyedSubmission();
  useLayoutEffect(() => () => current.current?.abort(), []);
  const busy = pending.size > 0;
  const reset = () => { setPreview(null); setError(''); setEditing(null); };

  const check = (exceptions = []) => run('term', async () => {
    setError('');
    const controller = new AbortController();
    current.current = controller;
    const calendar = { kind, timezone, rollover };
    const range = {};
    if (kind === 'explicit') calendar.dates = dates;
    else range.count = Number(count);
    if (kind === 'weekly') {
      calendar.meeting_day = weekday;
      if (from) range.from = from;
    }
    const term = { calendar, range, exceptions, ...(planId && { planId }) };
    const ref = { id: value.id, revision: value.revision };
    try {
      const result = await api.libraryAction('preview', { ref, term }, controller.signal);
      if (controller.signal.aborted) return;
      if (result === null) return deny();
      if (result.error) return setError(result.error);
      const local = forecast(result.plans, term, { now: result.term.asOf });
      if (JSON.stringify(local) !== JSON.stringify(result.term)) {
        reset();
        return setError('Dates or choices differ from the server. Reload before continuing.');
      }
      if (kind === 'weekly' && !from) {
        setFrom(local.today);
        term.range.from = local.today;
      }
      setPreview({ ...local, plans: result.plans, exceptions, term, ref });
      setEditing(null);
    } catch {
      if (!controller.signal.aborted) setError('Schedule unavailable. Check your settings and try again.');
    }
  });

  return <div className="instruct-library instruct-schedule">
    <fieldset disabled={busy} onChange={reset}>
      <FieldRow>
        <label>Published revision<Select density="compact" value={index} onChange={event => {
          setIndex(Number(event.target.value)); setPlan('');
        }}>{published.map(({ value: version, adopted }, i) => <option key={i} value={i}>
          {version.title} · Revision {version.revision}{adopted ? ' · adopted' : ''}
        </option>)}</Select></label>
        {value.plans?.length > 1 && <label>Lesson order<Select density="compact" value={planId} onChange={event => setPlan(event.target.value)}>
          <option value="">In order, once each</option>
          {value.plans.map(plan => <option key={plan.id} value={plan.id}>Repeat {plan.title}</option>)}
        </Select></label>}
      </FieldRow>
      <FieldRow>
        <label>Calendar<Select density="compact" value={kind} onChange={event => setKind(event.target.value)}>
          <option value="weekly">Weekly</option><option value="explicit">Specific dates</option><option value="on-demand">On demand</option>
        </Select></label>
        {kind === 'weekly' && <>
          <label>Starting on<input className="ds-input" type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
          <label>Weekday<Select density="compact" value={weekday} onChange={event => setWeekday(event.target.value)}>
            {WEEKDAYS.map(day => <option value={day} key={day}>{day[0].toUpperCase() + day.slice(1)}</option>)}
          </Select></label>
        </>}
        {kind !== 'explicit' && <label>Opportunities<input className="ds-input" type="number" min={1} max={MAX_OCCURRENCES}
          value={count} onChange={event => setCount(event.target.value)} /></label>}
      </FieldRow>
      {kind === 'explicit' && <>
        {dates.map((date, i) => <div className="instruct-line" key={i}>
          <label>Date {i + 1}<input className="ds-input" type="date" value={date}
            onChange={event => setDates(dates.map((day, n) => i === n ? event.target.value : day))} /></label>
          {dates.length > 1 && <Button variant="plain" density="compact" onClick={() => {
            reset(); setDates(dates.filter((_, n) => n !== i));
          }}>Remove date {i + 1}</Button>}
        </div>)}
        <Button variant="secondary" density="compact" disabled={dates.length >= MAX_OCCURRENCES}
          onClick={() => { reset(); setDates([...dates, '']); }}>Add date</Button>
      </>}
      <FieldRow>
        <label>Time zone<input className="ds-input" value={timezone} onChange={event => setZone(event.target.value)} /></label>
        <label>Day rolls over at<input type="time" className="ds-input" value={rollover} onChange={event => setTime(event.target.value)} /></label>
      </FieldRow>
      <p>Changing term settings clears preview edits. Leave the start date blank to use the current planning day.</p>
      <Button density="compact" onClick={() => check(preview?.exceptions)}>Preview term</Button>
    </fieldset>
    {busy && <p role="status">Checking preview…</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <fieldset disabled={busy}>
      <p role="status">Planning day {preview.today} · Forecast only. Assumes successful participation. No progress is saved.</p>
      <Grid {...{ preview, materials }} edit={setEditing} />
      {editing && <Editor key={editing.item.key + '/' + editing.activity?.slotId} {...editing} materials={materials}
        edit={preview.exceptions.find(change => change.key === editing.item.key) ?? { key: editing.item.key }}
        close={() => setEditing(null)} apply={next => check([...preview.exceptions.filter(row => row.key !== editing.item.key), next])} />}
    </fieldset>}
    <Enrollment {...{ api, programs, deny }} preview={busy || error ? null : preview} adopted={published[index].adopted} />
  </div>;
}

function describe(config, materials) {
  if (!config) return 'Waiting';
  const ref = config.material;
  return materials.find(row => row.id === ref?.id && row.owner === ref.owner && row.revision === ref.revision)?.title
    ?? config.instructions ?? 'Material unavailable';
}

export function Grid({ preview: { plans, occurrences }, materials, edit }) {
  const byPlan = new Map(plans.map(plan => [plan.id, plan]));
  const rows = new Map();
  for (const item of occurrences) {
    // An unnamed activity takes its number from its place in its own lesson, as in the Library.
    (byPlan.get(item.planId)?.activities ?? []).forEach((activity, index) => {
      if (!rows.has(activity.slotId)) rows.set(activity.slotId, activity.section || 'Activity ' + (index + 1));
    });
  }
  return <div className="instruct-grid" tabIndex={0} role="region" aria-label="Schedule choices">
    <table>
      <caption>Predicted choices</caption>
      <thead><tr><th scope="col">Activity</th>{occurrences.map(item => <th key={item.key} scope="col">
        <Button density="compact" variant="secondary" onClick={() => edit({ item })}>{heading(item)}</Button>
        {item.originalDate !== item.effectiveDate && <p>From {item.originalDate}</p>}
        {item.collision && <p role="alert">Date conflict</p>}
        {item.skipped ? <p>Skipped</p> : <p>{byPlan.get(item.planId)?.title ?? 'End of program'}</p>}
        {item.absent && <p>Absent</p>}
      </th>)}</tr></thead>
      <tbody>{Array.from(rows, ([id, title]) => <tr key={id}><th scope="row">{title}</th>
        {occurrences.map(item => {
          const row = item.rows.find(entry => entry.slotId === id);
          if (!row) return <td key={item.key}>—</td>;
          if (['elapsed', 'absent'].includes(row.reason)) return <td key={item.key}>{reasons[row.reason]}</td>;
          const activity = byPlan.get(item.planId).activities.find(entry => entry.slotId === id);
          const config = choices(activity)[row.selection];
          const label = config ? describe(config, materials) : reasons[row.reason];
          return <td key={item.key}>
            <Button density="compact" variant="plain" aria-label={[heading(item), title, label].join(' · ')}
              onClick={() => edit({ item, activity, row })}>{label}</Button>
            {config && <Status state={['once', 'carry'].includes(row.reason) ? 'complete' : 'incomplete'}>{reasons[row.reason]}</Status>}
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Editor({ item, activity, row, materials, edit, apply, close }) {
  const top = useRef(null);
  useLayoutEffect(() => { top.current?.focus(); }, []);
  const cell = edit.cells?.find(value => value.planId === item.planId && value.slotId === activity?.slotId);
  const [kind, setKind] = useState(cell?.kind ?? '');
  const [choice, setChoice] = useState(cell?.input ?? row?.selection ?? 0);
  const [move, setMove] = useState(edit.move ?? '');
  const [absent, setAbsent] = useState(item.absent);
  const selected = activity && choices(activity)[row.selection];
  function save() {
    if (!activity) return apply({ ...edit, move: move || undefined, absent });
    const cells = (edit.cells ?? []).filter(value => value !== cell);
    if (kind) cells.push({ planId: item.planId, slotId: activity.slotId, kind, ...(kind !== 'omit' && { input: choice }) });
    apply({ ...edit, cells });
  }
  return <section>
    <h3 ref={top} tabIndex={-1}>{heading(item)} · {activity?.section || (activity ? 'Activity' : 'Opportunity')}</h3>
    {activity ? <>
      <p>{reasons[row.reason]} · Advance on {activity.progression ?? 'completion'}</p>
      {selected?.material && <p>{describe(selected, materials)} · Revision {selected.material.revision}</p>}
      {selected?.instructions && <p>{selected.instructions}</p>}
      {selected?.tempo && <p>{selected.tempo} bpm</p>}
      {activity.cues?.map((cue, i) => <p key={i}>{cue.operation} {cue.args?.text}</p>)}
      <FieldRow>
        <label>Change<Select density="compact" value={kind} onChange={event => setKind(event.target.value)}>
          <option value="">Use published rule</option><option value="once">One time</option>
          <option value="carry">Carry forward</option><option value="omit">Omit</option>
        </Select></label>
        {['once', 'carry'].includes(kind) && <label>Choice<Select density="compact" value={choice}
          onChange={event => setChoice(Number(event.target.value))}>
          {choices(activity).map((option, i) => <option value={i} key={i}>{i + 1} · {describe(option, materials)}</option>)}
        </Select></label>}
      </FieldRow>
    </> : <>
      {item.originalDate && <label>Move to<input className="ds-input" type="date" value={move} onChange={event => setMove(event.target.value)} /></label>}
      <label><input type="checkbox" checked={absent} onChange={event => setAbsent(event.target.checked)} />Absent</label>
      <Button density="compact" variant="secondary" onClick={() => apply({ ...edit, skipped: !item.skipped })}>
        {item.skipped ? 'Restore' : 'Skip'}
      </Button>
    </>}
    <nav>
      <Button density="compact" onClick={save}>Apply to preview</Button>
      <Button density="compact" variant="plain" onClick={close}>Cancel</Button>
    </nav>
  </section>;
}
