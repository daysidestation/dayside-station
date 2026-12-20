import React, { useState, useEffect } from 'react';
import { beatRegistry } from '../BeatView.jsx';
import { validateLesson, publicationDraft } from '../../portable/lesson.mjs';
import { BeatFields, References } from './BeatFields.jsx';
import { LessonPreview } from './LessonPreview.jsx';
import './LessonEditor.scss';

const text = (value) => (typeof value === 'string' ? value : '');
function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
function Library({ client, open }) {
  const [rows, setRows] = useState();
  const [error, setError] = useState('');
  useEffect(() => {
    client
      .list()
      .then(setRows)
      .catch((e) => setError(e.message));
  }, [client]);
  return (
    <section className="le-card">
      <div className="le-row">
        <h2>Lessons</h2>
        <button
          className="le-primary"
          onClick={() => open({ id: newId(), objective: '', author: 'parent', beats: [] })}
        >
          New lesson
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {rows?.length === 0 && (
        <p>Start with an objective, then add the slides and questions in your lesson.</p>
      )}
      {rows?.map((row) => (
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
            {text(row.author)} · {row.id} · revision {row.revision}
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
      {review.errors.map((error, i) => (
        <p role="alert" key={i}>
          {error.path} · {error.message}
        </p>
      ))}
      {!review.errors.length && (
        <>
          <label>
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            I reviewed all beats, answer keys and sources as a parent or authorized publisher.
          </label>
          <button disabled={!checked} className="le-primary" onClick={publish}>
            Publish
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
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);
  const [review, setReview] = useState();
  const [published, setPublished] = useState();
  const dirty = doc !== saved;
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
        setSaved(doc);
      } catch (e) {
        setFailed(e.message);
      } finally {
        setSaving(false);
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [doc, dirty, saving, failed, revision, delay, client]);

  function edit(changes) {
    setDoc({ ...doc, ...changes });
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
      {Guard && <Guard dirty={dirty || busy} />}
      <fieldset disabled={busy} className="le-workspace">
        <header className="le-card">
          <div className="le-row">
            <button disabled={dirty} onClick={close}>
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
            <button
              className="le-primary"
              disabled={dirty || !revision || !!errors.length}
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
          </div>
          {failed && (
            <div role="alert">
              {failed} <button onClick={() => setFailed('')}>Retry save</button>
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
          <label>
            Objective
            <input
              value={text(doc.objective)}
              onChange={(e) => edit({ objective: e.target.value })}
            />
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
              <input
                value={doc.authorId ?? ''}
                onChange={(e) => edit({ authorId: e.target.value })}
              />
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
                        setDoc(publicationDraft(previous, revision));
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
          {errors.map((e, i) => (
            <small key={i}>
              {e.path} · {e.message}
            </small>
          ))}
          {Extensions && (
            <Extensions
              draft={{ ...doc, revision }}
              dirty={dirty}
              onChange={(changes) => {
                edit(changes);
                select(0);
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
                setHistory(await client.history(id));
              })
            }
          />
        )}
        <div className="le-columns">
          <section className="le-card">
            <strong>Sequence · {beats.length}</strong>
            {beats.map((b, i) => (
              <button key={i} aria-pressed={index === i} onClick={() => select(i)}>
                {i + 1} · {text(b?.use).split('@')[0] || 'Choose module'}
                <small>
                  {(text(b?.with?.text) || text(b?.with?.prompt) || text(b?.with?.alt)).slice(
                    0,
                    42,
                  )}
                </small>
              </button>
            ))}
            <button
              onClick={() => insert({ id: newId(), use: 'text@1', with: {} }, beat ? index + 1 : 0)}
            >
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
                      patch({ with: { ...beat.with, src: await client.upload(file) } }),
                    )
                  }
                />
                <References beat={beat} patch={patch} client={client} newId={newId} />
              </section>
              <LessonPreview beat={beat} registry={registry} />
            </>
          )}
        </div>
      </fieldset>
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
          close={() => open(null)}
        />
      ) : (
        <Library client={client} open={open} />
      )}
    </div>
  );
}
