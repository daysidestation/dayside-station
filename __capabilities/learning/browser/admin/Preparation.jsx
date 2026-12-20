import React, { useState, useEffect } from 'react';
import { missingCards } from '../../portable/packet.mjs';

export function Assignment({ draft, client, edit, dirty, run, reload, selected }) {
  const [students, setStudents] = useState([]);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [source, setSource] = useState('');
  const [code, setCode] = useState('SC');
  const a = draft.assignment ?? {};
  const packet = draft.packet;
  const missing = missingCards(draft);
  const update = (patch) => edit({ assignment: { ...a, ...patch } });
  useEffect(() => {
    client
      .students()
      .then(setStudents)
      .catch((e) => setProblem(e.message));
  }, [client]);
  const name = students.find((p) => p.id === a.student)?.name;
  const url = client.captureUrl(draft.id, packet?.batch);
  const disabled = dirty || !draft.revision;
  return (
    <details open={!!draft.assignment || !!packet || client.captureId === draft.id}>
      <summary>
        Prepare in School · {name || 'Unassigned'} · {draft.status || 'Draft'}
      </summary>
      {problem && <p role="alert">{problem}</p>}
      <label>
        Student
        <select
          value={a.student ?? ''}
          onChange={(e) => {
            const student = e.target.value;
            edit({
              assignment: { ...a, student, shared: false },
              author: student ? 'student' : draft.author,
              authorId: student,
            });
          }}
        >
          <option value="">Choose before sharing</option>
          {students.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Due date
        <input type="date" value={a.due ?? ''} onChange={(e) => update({ due: e.target.value })} />
      </label>
      <label>
        Writing prompts
        <textarea value={a.prompt ?? ''} onChange={(e) => update({ prompt: e.target.value })} />
      </label>
      <details>
        <summary>Allowed sources and media</summary>
        <p>Choose exact passages, Plex IDs or article titles. Students can search within this selection.</p>
        <select aria-label="Source type" value={code} onChange={(e) => setCode(e.target.value)}>
          {['SC', 'PX', 'WP'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input aria-label="Allowed reference" value={source} onChange={(e) => setSource(e.target.value)} />
        <button
          disabled={!source.trim() || (a.sources ?? []).length >= 24}
          onClick={() => {
            update({ sources: [...(a.sources ?? []), { code, query: source.trim() }] });
            setSource('');
          }}
        >
          Allow reference
        </button>
        {(a.sources ?? []).map((r, i) => (
          <button key={i} onClick={() => update({ sources: a.sources.filter((x) => x !== r) })}>
            Remove {r.code} · {r.query}
          </button>
        ))}
        {selected?.with?.src && (
          <button
            onClick={() =>
              update({
                media: [
                  ...(a.media ?? []),
                  {
                    use: selected.use,
                    src: selected.with.src,
                    title:
                      selected.with.alt ||
                      selected.with.transcript ||
                      'Slide ' + (draft.beats.indexOf(selected) + 1),
                  },
                ],
              })
            }
          >
            Allow selected slide media for reuse
          </button>
        )}
        {(a.media ?? []).map((r, i) => (
          <button key={i} onClick={() => update({ media: a.media.filter((x) => x !== r) })}>
            Remove {r.title}
          </button>
        ))}
      </details>
      {!disabled && (
        <details>
          <summary>Scan with phone</summary>
          <p>Sign in as an adult on your phone. Confirm the student and topic before importing.</p>
          <img
            width="180"
            height="180"
            alt="Open this draft on your phone"
            src={'/api/v1/qrcode?size=360&data=' + encodeURIComponent(url)}
          />
        </details>
      )}
      {packet && (
        <>
          <p>
            Packet {packet.batch} · {packet.count} cards ·{' '}
            {packet.style === 'placement' ? 'Order ordinary cards manually' : missing.length + ' missing'}
          </p>
          {missing.map((n) => (
            <button
              key={n}
              onClick={() => edit({ packet: { ...packet, omitted: [...(packet.omitted ?? []), n] } })}
            >
              Omit blank card {n}
            </button>
          ))}
          {packet.omitted?.length > 0 && (
            <button onClick={() => edit({ packet: { ...packet, omitted: [] } })}>
              Restore omitted cards
            </button>
          )}
        </>
      )}
      <button
        disabled={disabled || !a.student || !!missing.length || !!draft.pendingCards?.length}
        onClick={() => {
          if (a.shared || window.confirm('Share this draft with ' + name + '?'))
            edit({
              assignment: { ...a, shared: !a.shared },
              ...(packet && { packet: { ...packet, closed: true } }),
            });
        }}
      >
        {a.shared ? 'Revoke student access' : 'Send to School'}
      </button>
      {draft.submission && draft.status !== 'approved' && (
        <>
          <p>Submitted revision {draft.submission.revision}</p>
          <label>
            Feedback for {selected ? 'slide ' + (draft.beats.indexOf(selected) + 1) : 'the lesson'}
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <button
            disabled={disabled || !message.trim()}
            onClick={() =>
              run(async () => {
                await client.sendBack(draft.id, draft.revision, message, selected?.id);
                await reload();
                setMessage('');
              })
            }
          >
            Return for changes
          </button>
        </>
      )}
    </details>
  );
}

export function Sources({ client, doc, beat, patch, newId, revision }) {
  const [term, setTerm] = useState('');
  const [items, setItems] = useState();
  const [error, setError] = useState('');
  const refs = beat.references ?? [];
  return (
    <section>
      <strong>My sources</strong>
      {refs.map((r, i) => (
        <button key={i} onClick={() => patch({ references: refs.filter((x) => x !== r) })}>
          Remove {r.code} · {r.query} {r.requestedSource}
        </button>
      ))}
      <label>
        Search assigned passages, keywords and articles
        <input value={term} onChange={(e) => setTerm(e.target.value)} />
      </label>
      <button
        onClick={async () => {
          setError('');
          try {
            setItems(await client.sources(doc.id, revision, term));
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        Find sources
      </button>
      {error && <p role="alert">{error}</p>}
      {items?.length === 0 && <p>No available matches. Ask your reviewer to add a source.</p>}
      {items?.map((r, i) => (
        <article key={i}>
          <strong>
            {r.code} · {r.title}
          </strong>
          <small>{r.sourceId}</small>
          <p className="le-excerpt">{r.text}</p>
          <button
            onClick={() =>
              patch({
                references: [
                  ...refs,
                  { id: newId(), code: r.code, query: r.query, requestedSource: r.sourceId },
                ],
              })
            }
          >
            {r.code === 'SC' ? 'Use this verse' : 'Use this reference'}
          </button>
        </article>
      ))}
      {doc.assignment.media
        ?.filter((m) => m.use === beat.use)
        .map((m, i) => (
          <button key={i} onClick={() => patch({ with: { ...beat.with, src: m.src } })}>
            Use {m.title}
          </button>
        ))}
    </section>
  );
}
