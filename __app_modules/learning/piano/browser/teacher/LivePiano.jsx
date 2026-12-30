import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Button, Select } from '@/lib/ui';
import { MusicXmlRenderer } from '../../../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx';
import { excerptMusicXml } from '../PianoKiosk/modes/Exercises/scorePassageXml.js';
import { eventsFor, maxPresses, practicing } from '../../portable/music/instruction.mjs';
import { lessonInput, lessonSound } from './lessonInput.mjs';
import { useScoreSource } from './scoreSource.js';
import './lesson.scss';

const labels = { practice: 'Student practice', demo: 'Teacher demonstration', playback: 'Example playback',
  backing: 'Student practice with backing track', video: 'Video', decision: 'Waiting for instructor' };
const keys = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const pitch = midi => keys[midi % 12] + (Math.floor(midi / 12) - 1);

export default function LivePiano({ view, name, busy, direct, teaching, watching, preview, sendingPreview, draft, draftKey }) {
  const demonstrating = teaching?.turn === 'demonstrator';
  if (demonstrating) view = { ...view, stage: 'demo' };
  const { title, id, revision, passage, stage, tempo, scale, attempts, result } = view;
  const { data, error } = useScoreSource(id || null);
  const prepared = useMemo(() => {
    if (scale) return { events: eventsFor({ scale }) };
    if (!data || data.revision !== revision || !passage) return null;
    const [start, end] = passage.split('-').map(bar => Number(bar) - 1);
    const { musicXml } = excerptMusicXml(data.xml, { start, end });
    return musicXml && { musicXml, events: eventsFor({ passage }, data.xml) };
  }, [data, revision, passage, scale]);
  if (error || view.kind === 'unavailable' || (data && !prepared)) {
    return <p role="alert">{error || 'Score changed or unavailable. Restore the selected revision to continue.'}</p>;
  }
  if (!prepared) return <p role="status">Loading passage…</p>;
  return <section className="piano-lesson" aria-label="Local Piano">
    <h4>{title} {passage && '· Bars ' + passage} · {tempo} bpm</h4>
    {prepared.musicXml && <div className="piano-lesson__paper"><MusicXmlRenderer musicXml={prepared.musicXml} scale={0.8} /></div>}
    {scale && <strong>{prepared.events.map(event => pitch(event.notes[0].midi)).join(' · ')}</strong>}
    <div role="status">{labels[stage]} · {attempts} {attempts === 1 ? 'attempt' : 'attempts'}
      {result && <p>{name} · {result.passed ? 'Passed' : 'Keep practicing'} · {result.matched} of {result.expected} notes · {result.wrong} wrong
        {' '}<progress value={result.matched} max={result.expected} aria-label="Matched notes" /></p>}
    </div>
    {(demonstrating || watching) && <p role="status">
      {Number.isInteger(teaching?.preview?.midi) ? 'Last note · ' + pitch(teaching.preview.midi) : 'Waiting for a note'}
    </p>}
    {direct && <Keyboard {...{ view, busy, direct, preview, sendingPreview, draft, draftKey, demonstrating }} events={prepared.events} />}
  </section>;
}

function Keyboard({ view, direct, busy, events, preview, sendingPreview, draft, draftKey, demonstrating }) {
  // An in-flight preview may skip intermediate display updates, but the
  // local performance must still receive every press and release.
  const blocked = busy && !sendingPreview;
  const broadcast = useRef();
  broadcast.current = preview;
  const { stage, passage, tempo, revisionNumber, attempts } = view;
  const [, repaint] = useReducer(value => value + 1, 0);
  const [audio] = useState(lessonSound);
  const [input] = useState(() => lessonInput({ sound: audio.sound, changed: repaint, passage,
    initialNotes: draft?.current?.key === draftKey && draft?.current?.take === view.take ? draft?.current?.notes : undefined,
    onPress: midi => broadcast.current?.({ type: 'preview', midi }) }));
  const [midi, setMidi] = useState(null);
  const [issue, setIssue] = useState('');
  const [bindings, setBindings] = useState({});
  const [media, setMedia] = useState({});
  const [finished, finish] = useState(false);
  const active = useRef(false);
  const lastTake = useRef(view.take);
  const ports = midi ? [...midi.inputs.values()].filter(port => port.state !== 'disconnected') : [];
  const buttons = useMemo(() => [...new Set(events.flatMap(event => event.notes.map(note => note.midi)))].sort((a,b) => a-b), [events]);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (draft) draft.current = { key: draftKey, take: lastTake.current, notes: input.notes() };
      input.reset();
      audio.close();
    };
  }, [audio, input, draft, draftKey]);
  useLayoutEffect(() => {
    // Repeat at the same stage still starts a fresh take. Detours retain
    // student presses until the instructor checks or restarts that take.
    if (stage === 'decision' || lastTake.current !== view.take) input.reset();
    lastTake.current = view.take;
    input.stage(stage);
    finish(false);
  }, [input, stage, revisionNumber, attempts, view.take]);
  useLayoutEffect(() => {
    if (!midi) return;
    const attached = [];
    function refresh() {
      for (const port of attached) port.onmidimessage = null;
      attached.length = 0;
      const next = { ...bindings };
      for (const [role, device] of Object.entries(bindings)) {
        const port = midi.inputs.get(device);
        if (!port || port.state === 'disconnected') {
          delete next[role];
          input.disconnect(device);
          continue;
        }
        attached.push(port);
        port.onmidimessage = ({ data }) => {
          if (!active.current || blocked || port.state === 'disconnected') return;
          const [status, note, velocity] = data;
          // Channel one only. Accompaniment channels stay out of practice.
          if (status === 144 || status === 128) input.note(device, note, status === 144 ? velocity : 0);
        };
      }
      if (Object.keys(next).length !== Object.keys(bindings).length) setBindings(next);
      repaint();
    }
    midi.onstatechange = refresh;
    refresh();
    return () => {
      midi.onstatechange = null;
      for (const port of attached) port.onmidimessage = null;
    };
  }, [midi, input, bindings, blocked]);

  useEffect(() => {
    if (stage !== 'playback') return;
    const beat = 60000 / tempo;
    const timers = [];
    let stop = 0;
    for (const event of events) for (const note of event.notes) {
      const start = event.onsetQuarter * beat;
      const end = start + (note.durationQuarters || event.durationQuarters || 1) * beat * 0.9;
      timers.push(setTimeout(() => input.note('playback', note.midi, 75), start));
      timers.push(setTimeout(() => input.note('playback', note.midi, 0), end));
      stop = Math.max(stop, end);
    }
    timers.push(setTimeout(() => finish(true), stop));
    return () => timers.forEach(clearTimeout);
  }, [events, input, stage, tempo, revisionNumber]);

  async function connect() {
    audio.enable();
    try {
      const access = await navigator.requestMIDIAccess();
      if (active.current) setMidi(access);
    } catch {
      if (active.current) setIssue('MIDI unavailable. Allow keyboard access or use the keys below.');
    }
  }
  function bind(role, id) {
    if (input.bind(role, id)) setBindings({ ...bindings, [role]: id });
  }
  function command(type) {
    audio.enable();
    input.release();
    direct({ type, ...(type === 'check' && { notes: input.notes() }) });
  }
  const notes = input.notes();
  const held = input.held();
  return <>
    {!demonstrating && <nav aria-label="Piano directions">
      {Object.entries({ playback: 'Play example', backing: 'Backing track', video: 'Video',
        practice: 'Resume practice' }).map(([type, label]) => type !== stage &&
        <Button key={type} variant="secondary" density="compact" disabled={busy} onClick={() => command(type)}>{label}</Button>)}
    </nav>}
    {['video', 'backing'].includes(stage) && <LocalMedia key={stage} stage={stage} file={media[stage]}
      choose={file => setMedia({ ...media, [stage]: file })} />}
    {finished && <p role="status">Example finished. Resume practice when ready.</p>}
    {(practicing(stage) || stage === 'demo') && <>
      {midi ? <div className="instruct-line">
        {['student', 'teacher'].map(role => <label key={role}>{role === 'teacher' ? 'Teacher' : 'Student'} keyboard
          <Select density="compact" value={bindings[role] ?? ''} disabled={busy} onChange={event => bind(role, event.target.value)}>
            <option value="">On-screen only</option>
            {ports.map(port => <option key={port.id} value={port.id}
              disabled={Object.entries(bindings).some(([r, id]) => r !== role && id === port.id)}>{port.name || port.id}</option>)}
          </Select>
        </label>)}
        <span>{ports.length ? 'Use MIDI channel 1.' : 'No keyboards connected.'}</span>
      </div> : <Button variant="secondary" density="compact" disabled={busy} onClick={connect}>Connect keyboards</Button>}
      {issue && <p role="alert">{issue}</p>}
      <div className="piano-lesson__keys" role="group" aria-label={stage === 'demo' ? 'Teacher keys' : 'Student keys'}>
        {buttons.map(midi => <Button key={midi} variant={held.includes(midi) ? 'primary' : 'secondary'} density="compact"
          disabled={blocked} onClick={() => {
            audio.enable();
            input.note('touch', midi, 80);
            setTimeout(() => active.current && input.note('touch', midi, 0), 250);
          }}>{pitch(midi)}</Button>)}
      </div>
      <div role="status">{held.length ? 'Playing ' + held.map(pitch).join(' · ') : 'Keys released'}
        {stage === 'demo' ? ' · Unscored demonstration' : ' · ' + notes.length + ' student notes'}</div>
      {practicing(stage) && <Button density="compact" disabled={busy || !notes.length} onClick={() => command('check')}>Check attempt</Button>}
      {notes.length >= maxPresses && <p role="alert">Note limit reached. Check this attempt or repeat.</p>}
    </>}
  </>;
}

function LocalMedia({ stage, file, choose }) {
  const video = stage === 'video';
  const [url, setUrl] = useState('');
  useLayoutEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  const Player = video ? 'video' : 'audio';
  return <>
    <label>{video ? 'Video file' : 'Backing track file'}
      <input type="file" accept={video ? 'video/*' : 'audio/*'} onChange={event => choose(event.target.files[0])} />
    </label>
    {file && url && <Player src={url} controls playsInline aria-label={file.name} />}
  </>;
}
