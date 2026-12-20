import { DraftAssets } from '../DraftAssets.jsx';
import { Assignment, Sources } from './Preparation.jsx';
import React, { useState, useEffect } from 'react';
import { beatRegistry } from '../BeatView.jsx';
import { validateLesson, publicationDraft } from '../../portable/lesson.mjs';
import { BeatFields, References } from './BeatFields.jsx';
import { LessonPreview } from './LessonPreview.jsx';
import './LessonEditor.scss';

const text = (value) => (typeof value === 'string' ? value : '');
function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, '0')).join(
    '',
  );
}
function Library({ client, open }) {
  const [rows, setRows] = useState();
  const [waiting, showWaiting] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    client
      .list()
      .then((items) => {
        setRows(items);
        if (client.captureId)
          return client.read(client.captureId).then((d) => {
            if (client.batch && client.batch !== d.packet?.batch)
              throw Error('This packet has been replaced. Open the latest packet.');
            open(d);
          });
      })
      .catch((e) => setError(e.message));
  }, [client]);
  return (
    <section className="le-card">
      <div className="le-row">
        <h2>{client.student ? 'My lessons' : 'Lessons'}</h2>
        {!client.student && (
          <>
            <button
              className="le-primary"
              onClick={() => open({ id: newId(), objective: '', author: 'parent', beats: [] })}
            >
              New lesson
            </button>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {rows?.length === 0 && (
        <p>
          {client.student
            ? 'No lessons assigned yet.'
            : 'Start with an objective, then add the slides and questions in your lesson.'}
        </p>
      )}
      {!client.student && rows?.some((row) => row.status === 'waiting') && (
        <button aria-pressed={waiting} onClick={() => showWaiting(!waiting)}>
          {waiting ? 'All lessons' : 'Waiting for review'} ·{' '}
          {rows.filter((row) => row.status === 'waiting').length}
        </button>
      )}
      {rows
        ?.filter((row) => !waiting || row.status === 'waiting')
        .map((row) => (
          <button
            key={row.id}
            onClick={() =>
              client
                .read(row.id)
                .then(open)
                .catch((e) => setError(e.message))
            }
          >
            {text(row.objective) || 'Untitled lesson'}
            <small>
              {row.student || text(row.author)} · revision {row.revision} · {row.status}
              {row.due && ' · due ' + row.due} {row.prompt} {row.feedback}
            </small>
          </button>
        ))}
    </section>
  );
}

function Review({ review, approve, publish }) {
  const [checked, setChecked] = useState(false);
  return (
    <section className="le-card" aria-label="Publisher review">
      <h3>Publisher review · revision {review.draft.revision}</h3>
      {review.references.map((result) => {
        const index = review.draft.beats.findIndex(
          (b) => Array.isArray(b.references) && b.references.some((r) => r?.id === result.id),
        );
        const ref = review.draft.beats[index]?.references.find((r) => r?.id === result.id);
        if (!ref) return null;
        return (
          <fieldset key={result.id}>
            <legend>
              Beat {index + 1} · {ref.query}
            </legend>
            {result.reason}
            {result.matches.map((match) => (
              <section key={match.id}>
                <strong>{match.title}</strong> · {match.id} · {match.mode}
                <p className="le-excerpt">{match.material?.text}</p>
                {ref.approval === match.approval &&
                (match.mode !== 'live' || (ref.allowLive && ref.optional)) ? (
                  'Approved'
                ) : (
                  <button onClick={() => approve(index, ref.id, match)}>
                    {match.mode === 'live' ? 'Allow optional live link to ' : 'Approve '}
                    {match.title}
                  </button>
                )}
              </section>
            ))}
          </fieldset>
        );
      })}
      {review.draft.assignment?.student &&
        review.draft.beats.map((b, i) => (
          <details key={b.id}>
            <summary>
              Check slide {i + 1}
              {b.answerKey != null ? ' · private answer ' + b.with.options[b.answerKey] : ''}
            </summary>
            <LessonPreview beat={b} registry={beatRegistry} />
            {b.with?.alt && <p>Description · {b.with.alt}</p>}
          </details>
        ))}
      {review.errors.map((error, i) => (
        <p role="alert" key={i}>
          {error.path} · {error.message}
        </p>
      ))}
      {!review.errors.length && (
        <>
          <label>
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I
            reviewed all beats, answer keys and sources as a parent or authorized publisher. I checked
            handwriting, descriptions and narration for private information.
          </label>
          <button disabled={!checked} className="le-primary" onClick={publish}>
            {review.draft.assignment?.student ? 'Certify and publish' : 'Publish'}
          </button>
        </>
      )}
    </section>
  );
}

function Workspace({ initial, client, close, registry, delay, Guard, Extensions }) {
  const [doc, setDoc] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [revision, setRevision] = useState(initial.revision ?? 0);
  const [index, select] = useState(0);
  const [removed, setRemoved] = useState();
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);
  const [review, setReview] = useState();
  const [published, setPublished] = useState();
  const dirty = doc !== saved;
  const learner = client.student;
  useEffect(() => {
    client.setBusy?.(dirty || busy || saving || capturing);
    return () => client.setBusy?.(false);
  }, [client, dirty, busy, saving, capturing]);
  useEffect(() => {
    if (!dirty && !busy && !capturing) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy, capturing]);
  function replaceDraft(next) {
    setSaved(next);
    setDoc(next);
    setRevision(next.revision);
    setReview(null);
    setPublished(null);
    setRemoved(null);
    select(0);
  }
  async function reload() {
    replaceDraft(await client.read(initial.id));
  }
  useEffect(() => {
    if ((!client.students && !learner) || dirty || busy || saving || capturing || !revision) return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const next = await client.read(initial.id);
        if (live && (next.revision > revision || next.status !== doc.status)) replaceDraft(next);
      } catch (e) {
        if (live) setError(e.message);
      }
    }, 10000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [revision, dirty, busy, saving, capturing, client, initial.id, learner, doc.status]);
  const { id } = doc;
  const beats = Array.isArray(doc.beats) ? doc.beats : [];
  const selected = beats[index];
  const beat =
    index < beats.length ? { ...selected, id: text(selected?.id), use: text(selected?.use) } : null;
  const errors = validateLesson(doc, registry);
  useEffect(() => {
    client
      .history(id)
      .then(setHistory)
      .catch((e) => setError(e.message));
  }, [id, client]);
  // Keep the in-flight snapshot distinct from subsequent edits. Only the
  // acknowledged revision can be used as the base for the next write.
  useEffect(() => {
    if (!dirty || saving || failed) return;
    const timer = setTimeout(async () => {
      setSaving(true);
      try {
        const result = await client.save({ ...doc, revision }, revision);
        setRevision(result.revision);
        const next = {
          ...doc,
          revision: result.revision,
          status: result.status,
          submission: result.submission,
        };
        setSaved(next);
        setDoc((current) => (current === doc ? next : current));
      } catch (e) {
        setFailed(e.message);
      } finally {
        setSaving(false);
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [doc, dirty, saving, failed, revision, delay, client]);

  function edit(changes) {
    setDoc((current) => ({ ...current, ...changes }));
    setReview(null);
    setPublished(null);
    setError('');
  }
  function patch(values) {
    edit({ beats: beats.map((b, i) => (i === index ? { ...b, ...values } : b)) });
  }
  function insert(item, at) {
    const next = beats.slice();
    next.splice(at, 0, item);
    edit({ beats: next });
    select(at);
  }
  function move(to) {
    const next = beats.slice();
    next.splice(index, 1);
    next.splice(to, 0, selected);
    edit({ beats: next });
    select(to);
  }
  async function run(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e.message);
      setReview(null);
    } finally {
      setBusy(false);
    }
  }
  function approve(at, refId, match) {
    edit({
      beats: beats.map((b, i) =>
        i !== at
          ? b
          : {
              ...b,
              references: b.references.map((r) =>
                r?.id === refId
                  ? {
                      ...r,
                      approval: match.approval,
                      ...(match.mode === 'live' ? { allowLive: true, optional: true } : {}),
                    }
                  : r,
              ),
            },
      ),
    });
  }
  return (
    <>
      <DraftAssets.Provider value={client.asset ? { load: client.asset, id } : null}>
        {Guard && <Guard dirty={dirty || busy || capturing} />}
        <fieldset disabled={busy} className="le-workspace">
          <header className="le-card">
            <div className="le-row">
              <button disabled={dirty || capturing} onClick={close}>
                ‹ Lessons
              </button>
              <span role="status">
                {busy
                  ? 'Working…'
                  : failed
                    ? 'Unsaved'
                    : dirty
                      ? 'Saving…'
                      : revision
                        ? 'Saved · revision ' + revision
                        : 'New draft'}
              </span>
              {learner ? (
                <button
                  className="le-primary"
                  disabled={
                    dirty || capturing || !!errors.length || ['approved', 'waiting'].includes(doc.status)
                  }
                  onClick={() => run(async () => replaceDraft(await client.submit(id, revision)))}
                >
                  Submit for review
                </button>
              ) : (
                <button
                  className="le-primary"
                  disabled={
                    dirty ||
                    capturing ||
                    !revision ||
                    !!errors.length ||
                    (!!doc.assignment?.student && doc.status !== 'waiting')
                  }
                  onClick={() =>
                    run(async () => {
                      const result = await client.preview(id);
                      if (result.draft.revision !== revision)
                        throw Error('Draft changed. Reopen from Lessons.');
                      setReview((previous) => ({ ...result, attempt: (previous?.attempt ?? 0) + 1 }));
                    })
                  }
                >
                  Review lesson
                </button>
              )}
            </div>
            {failed && (
              <div role="alert">
                {failed}
                <button
                  onClick={() => {
                    const url = URL.createObjectURL(
                      new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }),
                    );
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = 'private-lesson-recovery.json';
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 60000);
                  }}
                >
                  Download private recovery copy
                </button>
                <button onClick={() => setFailed('')}>Retry save</button>
                <button
                  onClick={() => {
                    if (window.confirm('Discard your unsaved changes?')) close();
                  }}
                >
                  Discard changes
                </button>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            {published && (
              <p role="status">
                Published by {published.publisher} · revision {published.revision}
              </p>
            )}
            {learner ? (
              <>
                <h2>{doc.objective}</h2>
                <p>
                  {doc.assignment.prompt} · {doc.status}{' '}
                  {doc.assignment.due && ' · due ' + doc.assignment.due}
                </p>
                {doc.feedback && (
                  <p role="status">
                    Reviewer feedback{' '}
                    {doc.feedback.beatId &&
                      '· slide ' + (beats.findIndex((b) => b.id === doc.feedback.beatId) + 1)}{' '}
                    · {doc.feedback.message}
                  </p>
                )}
                <small>Choose slides in sequence to rehearse. No attendance or scores are recorded.</small>
              </>
            ) : (
              <>
                <label>
                  Objective
                  <input value={text(doc.objective)} onChange={(e) => edit({ objective: e.target.value })} />
                </label>
                <div className="le-row">
                  <label>
                    Author role
                    <select
                      value={doc.author ?? 'student'}
                      onChange={(e) => edit({ author: e.target.value })}
                    >
                      {['student', 'teacher', 'parent'].map((role) => (
                        <option key={role}>{role}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Author name or ID
                    <input value={doc.authorId ?? ''} onChange={(e) => edit({ authorId: e.target.value })} />
                  </label>
                  <small>Lesson ID · {id}</small>
                </div>
                <details>
                  <summary>Publication history ({history.length})</summary>
                  {history
                    .slice()
                    .reverse()
                    .map((row) => (
                      <p key={row.revision}>
                        Revision {row.revision} · {row.objective} · {text(row.author)} · published by{' '}
                        {row.publisher}
                        <button
                          disabled={dirty}
                          onClick={() =>
                            run(async () => {
                              const previous = await client.published(id, row.revision);
                              setDoc({
                                ...publicationDraft(previous, revision),
                                assignment: doc.assignment,
                                packet: doc.packet,
                                pendingCards: doc.pendingCards,
                              });
                              select(0);
                              setRemoved(null);
                              setReview(null);
                              setPublished(null);
                            })
                          }
                        >
                          Restore revision {row.revision} as draft
                        </button>
                      </p>
                    ))}
                </details>
                {client.students && (
                  <Assignment
                    {...{ client, edit, dirty, run, reload, selected }}
                    draft={{ ...doc, revision }}
                  />
                )}
                {client.schedule &&
                  (published?.certification || doc.status === 'approved') &&
                  !dirty &&
                  client.schedule(id, revision)}
              </>
            )}
            {errors.map((e, i) => (
              <small key={i}>
                {e.path} · {e.message}
              </small>
            ))}
            {Extensions && (
              <Extensions
                draft={{ ...doc, revision }}
                dirty={dirty}
                onBusy={setCapturing}
                client={client}
                onChange={(changes) => {
                  edit(changes);
                  if (changes.pendingCards) select(0);
                  setRemoved(null);
                }}
              />
            )}
          </header>
          {review && (
            <Review
              key={review.attempt}
              review={review}
              approve={approve}
              publish={() =>
                run(async () => {
                  const result = await client.publish(id, revision);
                  setReview(null);
                  setPublished(result);
                  if (result.certification) {
                    const approved = { ...doc, status: 'approved' };
                    setDoc(approved);
                    setSaved(approved);
                  }
                  setHistory(await client.history(id));
                })
              }
            />
          )}
          <fieldset disabled={capturing} className="le-columns">
            <section className="le-card">
              <strong>Sequence · {beats.length}</strong>
              {beats.map((b, i) => (
                <button key={i} aria-pressed={index === i} onClick={() => select(i)}>
                  {i + 1} · {text(b?.use).split('@')[0] || 'Choose module'}
                  <small>
                    {(text(b?.with?.text) || text(b?.with?.prompt) || text(b?.with?.alt)).slice(0, 42)}
                  </small>
                </button>
              ))}
              <button onClick={() => insert({ id: newId(), use: 'text@1', with: {} }, beat ? index + 1 : 0)}>
                Add beat
              </button>
              {removed && (
                <button
                  onClick={() => {
                    insert(removed.beat, Math.min(removed.index, beats.length));
                    setRemoved(null);
                  }}
                >
                  Undo delete
                </button>
              )}
            </section>
            {beat && (
              <>
                <section className="le-card" key={beat.id}>
                  <div className="le-row">
                    <button disabled={!index} onClick={() => move(index - 1)}>
                      Move up
                    </button>
                    <button disabled={index === beats.length - 1} onClick={() => move(index + 1)}>
                      Move down
                    </button>
                    <button
                      onClick={() => {
                        setRemoved({ beat: selected, index });
                        edit({ beats: beats.filter((_, i) => i !== index) });
                        select(Math.max(0, index - 1));
                      }}
                    >
                      Delete beat
                    </button>
                  </div>
                  {errors.some((error) => error.path === 'beats[' + index + '].id') && (
                    <button onClick={() => patch({ id: newId() })}>Assign unique beat ID</button>
                  )}
                  <BeatFields
                    key={beat.use}
                    beat={beat}
                    registry={registry}
                    patch={patch}
                    client={client}
                    upload={(file) =>
                      run(async () =>
                        patch({ with: { ...beat.with, src: await client.upload(file, id, revision) } }),
                      )
                    }
                  />
                  {learner ? (
                    <Sources
                      key={revision + ':' + beat.id}
                      {...{ client, doc, beat, patch, newId, revision }}
                    />
                  ) : (
                    <References beat={beat} patch={patch} client={client} newId={newId} />
                  )}
                </section>
                <LessonPreview beat={beat} registry={registry} />
              </>
            )}
          </fieldset>
        </fieldset>
      </DraftAssets.Provider>
    </>
  );
}

export function LessonEditor({ client, registry = beatRegistry, delay = 650, Guard, Extensions }) {
  const [doc, open] = useState(null);
  return (
    <div className="le-editor">
      {doc ? (
        <Workspace
          {...{ client, registry, delay, Guard, Extensions }}
          initial={doc}
          close={() => {
            if (client.captureId) window.location.assign('/admin/content/lessons');
            else open(null);
          }}
        />
      ) : (
        <Library client={client} open={open} />
      )}
    </div>
  );
}
