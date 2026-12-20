import React, { useEffect, useRef, useState } from 'react';
import { CardReview } from './CardReview.jsx';
import { insertCard } from '../portable/cards.mjs';

function savePdf(encoded) {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = 'lesson-cards.pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function pcmRecording(file) {
  if (file.size > 24000000) throw Error('Choose an audio file under 24 MB');
  const context = new AudioContext({ sampleRate: 24000 });
  try {
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    if (audio.duration > 120 || audio.sampleRate !== 24000)
      throw Error('Choose a recording under two minutes');
    const samples = audio.getChannelData(0);
    const bytes = new DataView(new ArrayBuffer(samples.length * 2));
    samples.forEach((v, i) => bytes.setInt16(i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
    const data = new Uint8Array(bytes.buffer);
    let binary = '';
    for (let i = 0; i < data.length; i += 8192)
      binary += String.fromCharCode(...data.subarray(i, i + 8192));
    return btoa(binary);
  } finally {
    await context.close();
  }
}

function Narration({ beats, save, report }) {
  const [selected, setSelected] = useState('');
  const [active, setActive] = useState(false);
  const alive = useRef(false);
  const recorder = useRef();
  const beat = beats.find((b) => b?.id === selected) ?? beats[0];
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (recorder.current) {
        recorder.current.onstop = null;
        recorder.current.stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);
  if (!beat) return null;
  async function start() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const r = new MediaRecorder(stream);
      recorder.current = r;
      const data = [];
      r.ondataavailable = (e) => data.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setActive(false);
        save(beat.id, new Blob(data, { type: r.mimeType }));
      };
      r.start();
      setActive(true);
      setTimeout(() => {
        if (r.state === 'recording') r.stop();
      }, 119000);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      report('Allow microphone access on a secure connection or attach audio.');
    }
  }
  return (
    <fieldset>
      <legend>Slide narration</legend>
      <label>
        Slide
        <select disabled={active} value={beat.id} onChange={(e) => setSelected(e.target.value)}>
          {beats.map((b, i) => (
            <option key={i} value={b?.id}>
              {i + 1} · {b?.with?.text || b?.with?.alt || b?.with?.prompt || b?.use}
            </option>
          ))}
        </select>
      </label>
      {beat.narration && (
        <>
          <audio controls src={beat.narration} />
          <button disabled={active} onClick={() => save(beat.id, null)}>
            Remove narration
          </button>
        </>
      )}
      {navigator.mediaDevices?.getUserMedia && window.MediaRecorder && (
        <button onClick={() => (active ? recorder.current.stop() : start())}>
          {active ? 'Stop and attach' : 'Record narration'}
        </button>
      )}
      <label>
        Attach audio · up to two minutes
        <input
          disabled={active}
          type="file"
          accept="audio/*"
          onChange={(e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) save(beat.id, file);
          }}
        />
      </label>
    </fieldset>
  );
}

export function Capture({ draft, client, onChange }) {
  const [size, setSize] = useState('3x5'),
    [style, setStyle] = useState('blank');
  const [labels, setLabels] = useState(false),
    [count, setCount] = useState(6);
  const [expected, setExpected] = useState(2),
    [ocr, setOcr] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, report] = useState('');
  const beats = Array.isArray(draft.beats) ? draft.beats : [];
  const queue = Array.isArray(draft.pendingCards) ? draft.pendingCards : [];
  const current = useRef();
  current.current = { beats, queue, onChange };
  const card = queue[0];
  async function run(action) {
    setBusy(true);
    report('');
    try {
      await action();
    } catch (e) {
      report(e.message);
    } finally {
      setBusy(false);
    }
  }
  function scan(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    run(async () => {
      const { items, warning } = await client.scan(file, { expected, ocr });
      const latest = current.current;
      if (items.length) latest.onChange({ pendingCards: [...latest.queue, ...items] });
      report(
        warning ||
          (!items.length
            ? 'Retake the photo'
            : ocr && items.some((i) => !i.text)
              ? 'No text read on a card. Enter it below.'
              : ''),
      );
    });
  }
  return (
    <details open={queue.length > 0 || undefined}>
      <summary>
        Paper cards and narration {queue.length ? '· ' + queue.length + ' to review' : ''}
      </summary>
      <fieldset disabled={busy}>
        <details>
          <summary>Print a new batch</summary>
          <div className="le-row">
            <label>
              Layout
              <select
                value={size}
                onChange={(e) => {
                  setSize(e.target.value);
                  if (e.target.value === 'two-up' && style === 'placement') setStyle('blank');
                }}
              >
                {['3x5', '4x6', 'two-up'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Paper
              <select
                value={style}
                onChange={(e) => {
                  setStyle(e.target.value);
                  setLabels(e.target.value === 'template');
                }}
              >
                {['blank', 'lined', 'template', ...(size === 'two-up' ? [] : ['placement'])].map(
                  (s) => (
                    <option key={s}>{s}</option>
                  ),
                )}
              </select>
            </label>
            <label>
              Cards
              <input
                type="number"
                min="1"
                max="48"
                value={count}
                onChange={(e) => setCount(+e.target.value)}
              />
            </label>
          </div>
          <label>
            <input
              type="checkbox"
              disabled={style === 'placement'}
              checked={labels}
              onChange={(e) => setLabels(e.target.checked)}
            />{' '}
            Print field labels
          </label>
          <button
            onClick={() =>
              run(async () => savePdf(await client.print({ size, style, count, labels })))
            }
          >
            Download PDF
          </button>
          <small>
            Print Letter at 100%. Cut on outer lines, preserving all four squares. Use placement
            sheets with ordinary cards inside the frame. Cut out the optional strip in the margin
            and attach it to the card. Write SC, PX or WP in Code and the source in Reference.
          </small>
        </details>
        <label>
          Cards in photo
          <select value={expected} onChange={(e) => setExpected(+e.target.value)}>
            <option>1</option>
            <option>2</option>
          </select>
        </label>
        <small>
          Fill the photo with one or two cards. Keep all corners visible and avoid glare. For a
          retake photograph just the affected card.
        </small>
        <label>
          <input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} /> Send
          cropped cards to the configured AI service for transcription
        </label>
        <label>
          Take photo
          <input type="file" capture="environment" accept="image/*" onChange={scan} />
        </label>
        <label>
          Choose photo
          <input type="file" accept="image/*" onChange={scan} />
        </label>
        {busy && <p role="status">Processing…</p>}
        {message && <p role="alert">{message}</p>}
        {card && (
          <CardReview
            key={card.scan}
            client={client}
            beats={beats}
            card={card}
            change={(values) =>
              onChange({ pendingCards: [{ ...card, ...values }, ...queue.slice(1)] })
            }
            discard={() => onChange({ pendingCards: queue.slice(1) })}
            accept={({ index, end, mode }) =>
              run(async () => {
                const src = end
                  ? await client.crop({ scan: card.scan, end, confirmed: true })
                  : null;
                const latest = current.current;
                if (latest.queue[0] !== card || latest.beats !== beats)
                  throw Error('Draft changed. Check this card again.');
                latest.onChange({
                  beats: insertCard(beats, card, index, mode, src),
                  pendingCards: latest.queue.slice(1),
                });
              })
            }
          />
        )}
        <Narration
          beats={beats}
          report={report}
          save={(id, file) =>
            run(async () => {
              const narration = file
                ? await client.voice({ pcm: await pcmRecording(file) })
                : undefined;
              const latest = current.current;
              latest.onChange({
                beats: latest.beats.map((b) => (b?.id === id ? { ...b, narration } : b)),
              });
            })
          }
        />
      </fieldset>
    </details>
  );
}
