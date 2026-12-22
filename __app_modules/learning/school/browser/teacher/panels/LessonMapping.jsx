import { useSchoolApi } from '../../runtime/useSchoolApi.js';
import { SchoolButton } from '../../portal/SchoolButton.jsx';
import { createPortal } from 'react-dom';
import {
  acquireGamepadCapture,
  acquireGamepadInputHost,
  getActionBus,
  gamepadPresence,
} from '../../../../../../__capabilities/screen-host/browser/input.mjs';
import { useEffect, useMemo, useState } from 'react';
import { RoomScreen } from '../../../../../../__capabilities/learning/browser/public.mjs';

const acquireHost = () => acquireGamepadInputHost(getActionBus());

function AssignedRoom({ api, path, id, onExit }) {
  const client = useMemo(() => {
    async function call(action, body) {
      const result = await api.request(path + action, { body });
      if (!result.ok) throw Object.assign(Error('School room unavailable'), { status: result.status });
      return result.data;
    }
    return {
      read: (id) => call('read', { id }),
      command: (id, command) => call('command', { id, command }),
    };
  }, [api, path]);
  return createPortal(
    <RoomScreen
      roomId={id}
      surface={{ gamepadPresence, inputs: ['select'], audio: typeof Audio !== 'undefined' }}
      mediaUrl={(id) => id && '/api/v1/stream/' + id}
      client={client}
      onExit={onExit}
      acquireHost={acquireHost}
      acquireCapture={acquireGamepadCapture}
    />,
    document.body,
  );
}

function StartRoom({ learnerId, revision, start, dirty }) {
  const [learner, setLearner] = useState(learnerId);
  const [bindings, setBindings] = useState({});
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const host = acquireHost();
    const release = acquireGamepadCapture((intent, id) => {
      if (intent.phase !== 'press' || document.hidden) return;
      setBindings((current) => ({ ...current, [id]: learner.trim() }));
      setWaiting(false);
    });
    return () => {
      release();
      host.release();
    };
  }, [waiting, learner]);
  const entries = Object.entries(bindings);
  return (
    <section>
      <p>
        Use the screen for {learnerId} alone, or bind each learner’s controller. All learners must be
        enrolled in this course and will use this mapping.
      </p>
      <label>
        Enrolled learner ID
        <input disabled={waiting} value={learner} onChange={(e) => setLearner(e.target.value)} />
      </label>
      <SchoolButton type="button" disabled={!learner.trim()} onClick={() => setWaiting(!waiting)}>
        {waiting ? 'Press a pad button or cancel' : 'Bind next pad'}
      </SchoolButton>
      {entries.map(([device, id]) => (
        <p key={device}>
          P{Number(device.split(':')[1]) + 1} · {id}{' '}
          <SchoolButton
            type="button"
            onClick={() => setBindings(Object.fromEntries(entries.filter(([key]) => key !== device)))}
          >
            Remove
          </SchoolButton>
        </p>
      ))}
      <SchoolButton
        type="button"
        disabled={dirty || waiting || (!!entries.length && !Object.values(bindings).includes(learnerId))}
        onClick={() => start(entries.length ? bindings : undefined)}
      >
        Start revision {revision} with {learnerId}
      </SchoolButton>
    </section>
  );
}

export default function LessonMapping({ learnerId, courseId }) {
  const api = useSchoolApi();
  const [lessonId, setLessonId] = useState('');
  const [book, setBook] = useState(null);
  const [sequence, setSequence] = useState([]);
  const [review, setReview] = useState(null);
  const [skills, setSkills] = useState(new Map());
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const path =
    '/guided-lesson/exchange/' + [learnerId, courseId].map(encodeURIComponent).join('/') + '/';
  async function run(action, body, accept) {
    setBusy(true);
    setMessage('');
    try {
      const response = await api.request(path + action, { body: { lessonId, ...body } });
      if (!response.ok) throw Error();
      accept(response.data);
    } catch {
      setMessage(
        action === 'start'
          ? 'Review the saved mapping again and check each learner’s enrollment.'
          : 'Check access, enrollment and lesson ID. Drafts require a new ID.',
      );
    } finally {
      setBusy(false);
    }
  }
  function inspect(result) {
    setReview(result);
    setSkills(new Map(result.saved?.rules.map((r) => [r.beatId, r.skill])));
  }
  const dirty =
    review?.saved &&
    review.questions.some(
      (q) =>
        q.eligible &&
        (skills.get(q.id) ?? '') !==
          (review.saved.rules.find((rule) => rule.beatId === q.id)?.skill ?? ''),
    );
  function adopt() {
    const rules = review.questions
      .filter((q) => q.eligible && skills.get(q.id)?.trim())
      .map((q) => ({ beatId: q.id, skill: skills.get(q.id) }));
    run('adopt', { rules, revision: review.revision }, inspect);
  }
  if (view) return <AssignedRoom api={api} path={path} id={view.id} onExit={() => setView(null)} />;
  return (
    <details>
      <summary>Workbook and live lessons</summary>
      <fieldset disabled={busy}>
        <label>
          Lesson ID
          <input
            value={lessonId}
            onChange={(e) => {
              setLessonId(e.target.value);
              setReview(null);
              setMessage('');
            }}
          />
        </label>
        <SchoolButton
          type="button"
          onClick={() =>
            run('workbook', {}, (result) => {
              setSequence([]);
              setBook(result);
            })
          }
        >
          Browse workbook
        </SchoolButton>
        {book && (
          <section>
            <p>Select examples and questions in presentation order. Select again to remove.</p>
            {book.issues.length > 0 && <p>Unavailable steps · {book.issues.join(', ')}</p>}
            <ul>
              {book.items.map(({ id, prompt }) => (
                <li key={id}>
                  <SchoolButton
                    type="button"
                    aria-pressed={sequence.includes(id)}
                    onClick={() =>
                      setSequence(
                        sequence.includes(id) ? sequence.filter((ref) => ref !== id) : [...sequence, id],
                      )
                    }
                  >
                    {sequence.includes(id) ? sequence.indexOf(id) + 1 + '. ' : ''}
                    {prompt} · {id}
                  </SchoolButton>
                </li>
              ))}
            </ul>
            <SchoolButton
              type="button"
              disabled={!lessonId || !sequence.length}
              onClick={() =>
                run('draft', { sequence, revision: book.revision }, () =>
                  setMessage('Draft saved. Review and publish in Admin.'),
                )
              }
            >
              Save new draft
            </SchoolButton>
          </section>
        )}
        <SchoolButton type="button" disabled={!lessonId} onClick={() => run('review', {}, inspect)}>
          Review publication
        </SchoolButton>
        {review && (
          <section>
            <p>
              Revision {review.revision} · Enter a skill for exact answer grading. Blank skills receive
              no credit.
            </p>
            {review.issues?.map((issue) => (
              <p key={issue}>{issue}</p>
            ))}
            {!!review.removed.length && <p>Removed · {review.removed.join(', ')}</p>}
            {!!review.changed.length && <p>Changed · {review.changed.join(', ')}</p>}
            {review.questions.map((q) => (
              <div key={q.id}>
                <p>
                  {q.id} · {q.prompt} · {q.options.join(' / ')} · Key {q.options[q.answerKey] ?? 'none'}
                </p>
                {q.eligible ? (
                  <label>
                    Skill for {q.id}
                    <input
                      value={skills.get(q.id) ?? ''}
                      onChange={(e) => setSkills(new Map(skills).set(q.id, e.target.value))}
                    />
                  </label>
                ) : (
                  <small>Ungraded or anonymous</small>
                )}
              </div>
            ))}
            <SchoolButton type="button" onClick={adopt}>
              Adopt revision {review.revision}
            </SchoolButton>
            {dirty && <p>Adopt your skill edits or undo them before starting.</p>}
            {review.saved && (
              <StartRoom
                dirty={dirty}
                learnerId={learnerId}
                revision={review.saved.revision}
                start={(bindings) =>
                  run(
                    'start',
                    {
                      revision: review.saved.revision,
                      mappingVersion: review.saved.mappingVersion,
                      bindings,
                    },
                    setView,
                  )
                }
              />
            )}
          </section>
        )}
      </fieldset>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
