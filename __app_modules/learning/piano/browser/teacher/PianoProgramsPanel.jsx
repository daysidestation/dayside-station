import { SkeletonText, Skeleton } from '#frontend/lib/ui';
import { useRef, useState } from 'react';
import "./PianoLessonSittingsPanel.scss";
import { pianoLearningApi } from "../learning.mjs";
import { usePanelFetch, PanelFrame, useTeacherWrite, SchoolButton, SchoolDialogFrame } from "../../../school/browser/teacher-panel.mjs";

function ProgramsShape() {
  return <div className="teacher-assignments" aria-hidden="true">
    <div className="teacher-assignments__group">
      <h3><SkeletonText width="35%" /></h3>
      <ol>{[0, 1].map(row => <li key={row}><SkeletonText width="65%" /></li>)}</ol>
    </div>
    <Skeleton width="40%" height="2.5em" />
  </div>;
}

async function load(learnerId) {
  const [programs, assignment] = await Promise.all([
    pianoLearningApi.programs(), pianoLearningApi.assignments(learnerId),
  ]);
  if (!programs.ok) return programs;
  if (!assignment.ok) return assignment;
  return { ok: true, status: 200, data: { programs: programs.data?.programs ?? [], assignment: assignment.data ?? {} } };
}

export default function PianoProgramsPanel({ learnerId, learnerName }) {
  const record = usePanelFetch(() => load(learnerId), {
    deps: [learnerId], panel: 'piano-programs', notFoundAs: 'unavailable',
    isEmpty: (data) => !(data?.programs ?? []).length,
  });
  const { run, busy, errors } = useTeacherWrite({ panel: 'piano-programs' });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState([]);
  const assignment = record.data?.assignment ?? { programs: [], updatedAt: null };

  const trigger = useRef(null);
  const baseline = useRef(null);
  const edit = (event) => {
    trigger.current = event.currentTarget;
    baseline.current = assignment.updatedAt ?? null;
    setDraft(assignment.programs ?? []);
    setEditing(true);
  };
  const toggle = (id) => setDraft((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  const move = (id, direction) => setDraft((current) => {
    const index = current.indexOf(id);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= current.length) return current;
    const updated = [...current];
    [updated[index], updated[next]] = [updated[next], updated[index]];
    return updated;
  });
  const programs = record.data?.programs ?? [];
  const programById = new Map(programs.map((program) => [program.id, program]));
  const choices = [
    ...draft.map((id) => programById.get(id) ?? { id, title: id }),
    ...programs.filter((program) => !draft.includes(program.id)),
  ];
  const save = () => run('save', ({ actorId, pin }) => pianoLearningApi.putAssignments(learnerId, {
    programs: draft, assignedBy: actorId, pin, baseUpdatedAt: baseline.current,
  }), { onSuccess: () => { setEditing(false); record.retry(); } });

  return (
    <PanelFrame componentId="PianoProgramsPanel" regionId="Piano-programs" reserve placeholder={ProgramsShape} title="Piano programs" state={record.state} resource={record}
      unavailableCopy="Piano learning is not installed on this station."
      emptyCopy="No piano programs are published yet.">
      {record.state === 'ok' && (
        <div aria-hidden={editing || undefined}>
          {(assignment.programs ?? []).length ? (
            <div className="teacher-assignments">
              <div className="teacher-assignments__group"><h3>Required, in order</h3><ol>{assignment.programs.map((id) => <li key={id}>{record.data.programs.find((program) => program.id === id)?.title ?? id}</li>)}</ol></div>
              {assignment.assignedBy && <p className="teacher-assignments__meta">Assigned by {assignment.assignedBy}</p>}
            </div>
          ) : <p className="teacher-panel__empty">No required piano program. The learner may still start optional programs.</p>}
          <SchoolButton variant="secondary" type="button" onClick={edit}>Edit piano programs</SchoolButton>
        </div>
      )}
      {record.state === 'ok' && editing && (
        <SchoolDialogFrame title="Edit piano programs" description={learnerName} closeLabel="Cancel"
          className="teacher-course-editor" closeDisabled={busy === 'save'} returnFocusRef={trigger}
          onClose={() => setEditing(false)}
          actions={<SchoolButton variant="primary" type="button" disabled={busy === 'save'} onClick={save}>Save</SchoolButton>}
        >
          <fieldset className="piano-program-picker">
            <legend>Required programs</legend>
            <p>Use the arrows to change the order of required programs.</p>
            {choices.map((program) => {
              const position = draft.indexOf(program.id);
              const steps = program.steps?.length;
              return (
                <div key={program.id} className="piano-program-picker__row">
                  <label className="teacher-assignments__pick">
                    <input type="checkbox" checked={position >= 0} onChange={() => toggle(program.id)} />
                    <span>
                      <strong>{position >= 0 && `${position + 1}. `}{program.title}</strong>
                      {steps != null && <small>{steps} {steps === 1 ? 'step' : 'steps'}{program.subtitle ? ` · ${program.subtitle}` : ''}</small>}
                    </span>
                  </label>
                  {position >= 0 && draft.length > 1 && (
                    <div className="piano-program-picker__order">
                      <SchoolButton variant="secondary" density="compact" type="button" aria-label={`Move ${program.title} up`}
                        disabled={position === 0} onClick={() => move(program.id, -1)}>↑</SchoolButton>
                      <SchoolButton variant="secondary" density="compact" type="button" aria-label={`Move ${program.title} down`}
                        disabled={position === draft.length - 1} onClick={() => move(program.id, 1)}>↓</SchoolButton>
                    </div>
                  )}
                </div>
              );
            })}
          </fieldset>
          {errors.save && <p className="teacher-panel__error" role="alert">{errors.save}</p>}
        </SchoolDialogFrame>
      )}
    </PanelFrame>
  );
}
