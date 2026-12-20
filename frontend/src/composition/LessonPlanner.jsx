import React, { useState } from 'react';
import {
  columnKey,
  peopleOn,
  itemInput,
  placementChoices,
} from '../../../__app_modules/household/agenda/browser/admin.mjs';
import { daysideApiResponse } from '../lib/api.mjs';

export function LessonPlanner({ table, people, dateChanges, params }) {
  const [open, setOpen] = useState(!!params.get('lesson'));
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Schedule a lesson</summary>
      {open &&
        (dateChanges ? (
          <Picker {...{ table, people, dateChanges, params }} />
        ) : (
          <p>Enable dated changes for this agenda to schedule a single meeting.</p>
        ))}
    </details>
  );
}
function Picker({ table, people, dateChanges, params }) {
  const [choices, setChoices] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState(
    params.has('lesson') ? params.get('lesson') + '.r' + params.get('revision') : '',
  );
  const [problem, setProblem] = useState('');
  const [date, setDate] = useState('');
  const [position, setPosition] = useState('');
  const [presenter, setPresenter] = useState('');
  const [helper, setHelper] = useState('');
  const [busy, setBusy] = useState(false);
  React.useEffect(() => {
    let live = true;
    daysideApiResponse('api/v1/admin/content/lessons', { method: 'GET' })
      .then(async (r) => {
        if (!r.ok) throw Error('Sign in as a lesson publisher to schedule lessons.');
        const rows = await r.json();
        if (live) setLoaded(true);
        if (live)
          setChoices(
            rows.flatMap((row) =>
              (row.certified ?? []).map((c) => ({ ...c, id: row.id, key: row.id + '.r' + c.revision })),
            ),
          );
      })
      .catch((e) => {
        if (live) setProblem(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  const lesson = choices.find((c) => c.key === selected);
  const columns = table.columns.filter((c) => !c.held && !c.skipped);
  const column = columns.find((c) => columnKey(c) === date);
  const existing = column?.rows.find(
    (r) =>
      itemInput(r.item).split('/')[1]?.split('.r')[0] === lesson?.id &&
      lesson &&
      itemInput(r.item).startsWith('app:lesson/'),
  );
  const placements = placementChoices(table, date, existing?.itemId).choices;
  const attending = column
    ? peopleOn(table.program, people, column.date).filter((p) => !p.away && p.entry.person)
    : [];
  const options = attending
    .map((p) => ({ ...p.entry, display: p.display }))
    .filter((p) => p.person && p.active !== false)
    .map(({ person, display }) => {
      const id = person.kind === 'guest' ? 'guest:' + person.id : person.id;
      return (
        <option key={id} value={id}>
          {display.name}
        </option>
      );
    });
  async function schedule() {
    if (existing && !window.confirm('Replace this lesson for this meeting only?')) return;
    setBusy(true);
    setProblem('');
    try {
      const target = ['app:lesson', selected, presenter, helper].filter(Boolean).join('/');
      const item = {
        title: lesson.objective + ' · r' + lesson.revision,
        target,
        action: 'Open',
        placement: placements.find((p) => p.value === position)?.placement,
      };
      await dateChanges.schedule(
        date,
        existing ? item : { ...item, id: 'once-lesson-' + lesson.id.slice(0, 120) },
        existing?.itemId,
      );
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} style={{ display: 'grid', gap: 10 }}>
      <label>
        Certified lesson{' '}
        <select
          value={lesson ? selected : ''}
          onChange={(e) => {
            setSelected(e.target.value);
            setPosition('');
          }}
        >
          <option value="">Choose a revision</option>
          {choices.map((c) => (
            <option key={c.key} value={c.key}>
              {c.objective} · {c.student} · revision {c.revision}
            </option>
          ))}
        </select>
      </label>
      <label>
        Meeting{' '}
        <select
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setPresenter('');
            setHelper('');
            setPosition('');
          }}
        >
          <option value="">Choose a date</option>
          {columns.map((c) => (
            <option key={columnKey(c)} value={columnKey(c)}>
              {columnKey(c)} {c.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Position{' '}
        <select value={position} onChange={(e) => setPosition(e.target.value)}>
          <option value="">End of meeting</option>
          {placements.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Presenter{' '}
        <select value={presenter} onChange={(e) => setPresenter(e.target.value)}>
          <option value="">Choose a presenter</option>
          {options}
        </select>
      </label>
      <label>
        Helper{' '}
        <select value={helper} onChange={(e) => setHelper(e.target.value)}>
          <option value="">None</option>
          {options}
        </select>
      </label>
      {loaded && !choices.length && <p>Certify a student submission in Lessons first.</p>}
      {loaded && selected && !lesson && (
        <p>This publication is unavailable. Choose another certified revision.</p>
      )}
      {column && !options.length && <p>Add people to this meeting before choosing a presenter.</p>}
      {existing && !existing.oneOff && (
        <p>This lesson already has a recurring row. Change its assignment in row settings.</p>
      )}
      <button
        disabled={
          !lesson ||
          !column ||
          !options.some((option) => option.props.value === presenter) ||
          (helper && !options.some((option) => option.props.value === helper)) ||
          presenter === helper ||
          !!(existing && !existing.oneOff)
        }
        onClick={schedule}
      >
        {existing ? 'Replace lesson' : 'Add to this meeting only'}
      </button>
      {problem && <p role="alert">{problem}</p>}
    </fieldset>
  );
}
export function LessonAssignments({ input, date, people, onSave }) {
  const [app, lesson, presenter, ...helpers] = input.split('/');
  const options = people
    .filter((p) => p.person)
    .map(({ person, display }) => {
      const id = person.kind === 'guest' ? 'guest:' + person.id : person.id;
      return (
        <option key={id} value={id}>
          {display.name}
        </option>
      );
    });
  const [selected, setSelected] = useState(presenter || '');
  const [help, setHelp] = useState(helpers);
  return (
    <div>
      <label>
        Presenter for {date}
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Choose a presenter</option>
          {options}
        </select>
      </label>
      <label>
        Helpers
        <select
          multiple
          value={help}
          onChange={(event) => setHelp(Array.from(event.target.selectedOptions, (option) => option.value))}
        >
          {options}
        </select>
      </label>
      <button
        type="button"
        disabled={!selected}
        onClick={() => onSave([app, lesson, selected, ...help.filter((id) => id !== selected)].join('/'))}
      >
        Assign for this meeting only
      </button>
    </div>
  );
}

export const datedLessons = {
  matches: (input) => /^app:lesson\//.test(input),
  title: 'Lesson assignments',
  Assignments: LessonAssignments,
  Picker: LessonPlanner,
};
