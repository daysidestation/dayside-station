import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { StarterCredits } from '../../../../../../../__capabilities/starter-library/browser/public.mjs';
import { usePianoMidi } from '../../PianoMidiContext.jsx';
import {
  whiteKeys, accidentalKeys, keyLabel, noteLabel, startLesson, advance, playNote,
} from '../../../../portable/practice/introToPiano.mjs';

// Local sound only. Never send a demonstration back through the MIDI input,
// where it could look like someone had played the exercise.

function usePracticeAudio(partials) {
  const audio = useRef(null);
  const [silent, setSilent] = useState(false);
  useEffect(() => () => { void audio.current?.close().catch(() => {}); }, []);
  const play = midi => {
    try {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!Context) { setSilent(true); return; }
      const ctx = audio.current ??= new Context();
      if (ctx.state === 'suspended') void ctx.resume().catch(() => setSilent(true));
      const start = ctx.currentTime;
      const fundamental = 440 * 2 ** ((midi - 69) / 12);
      for (const [partial, level, decay] of partials) {
        const osc = ctx.createOscillator();
        const envelope = ctx.createGain();
        osc.frequency.value = fundamental * partial;
        envelope.gain.setValueAtTime(0, start);
        envelope.gain.linearRampToValueAtTime(level, start + 0.008);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + decay);
        osc.connect(envelope).connect(ctx.destination);
        osc.start(start);
        osc.stop(start + decay + 0.02);
      }
    } catch { setSilent(true); }
  };
  return { play, silent };
}

const relativePitch = n => keyLabel(n) || (n < 60 ? 'a lower octave' : 'a higher octave');
function Staff({ notes, offset, trebleClefPath }) {
  // A step on the diatonic scale is half a staff space. Middle C has
  // one ledger line below the bottom (E) line in the treble clef.
  const description = notes.map(n => {
    const step = whiteKeys.indexOf(n);
    return ['ledger line below', 'space below', 'bottom line', 'first space', 'second line'][step];
  });
  return <svg className="intro-piano__staff" viewBox="0 0 320 96" role="img"
    aria-label={'Treble clef. Notes on the ' + description.join(', ') + '.'}>
    {[16, 28, 40, 52, 64].map(y => <path key={y} d={`M6 ${y} H314`} stroke="currentColor" strokeWidth="1.25" />)}
    <path d={trebleClefPath}
      fill="none" stroke="currentColor" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round"/>
    <circle cx="24" cy="78" r="4" fill="currentColor" />
    {notes.map((n,i)=>{
      const x = 55 + (i + 0.5) * 250 / notes.length;
      const y = 76 - whiteKeys.indexOf(n) * 6;
      return <g key={i} transform={`translate(${x} ${y})`} data-state={i===offset?'target':i<offset?'played':'next'}>
        {n===60 && <path d="M-14 0 H14" stroke="currentColor" strokeWidth="1.5" />}
        <ellipse rx="8" ry="5.6" transform="rotate(-23)" fill="currentColor" />
        <path d="M7 -2 V-34" stroke="currentColor" strokeWidth="2.2" />
      </g>;
    })}
  </svg>;
}

function PracticeKeys({ unit, target, wrong, onPlay }) {
  const key = (midi, black) => {
    const after = whiteKeys.findIndex(white => white > midi);
    const state = wrong === midi ? 'wrong' : target === midi && !unit.assessment ? 'target' : undefined;
    return <button key={midi} type="button" className={black?'is-black':'is-white'}
      data-state={state} data-pitch={midi} aria-label={keyLabel(midi)}
      style={black ? { left: (after * 100 / whiteKeys.length) + '%' } : undefined}
      onClick={() => onPlay(midi)}>
      {state === 'target' && <span className="intro-piano__guide" aria-hidden="true" />}
      <span>{noteLabel(midi)}</span>
    </button>;
  };
  return <div className="intro-piano__keys" role="group" aria-label="One octave from middle C">
    {whiteKeys.map(n => key(n,false))}
    {accidentalKeys.map(n => key(n,true))}
  </div>;
}

function noteHint({unit, offset, wrong, target}) {
  if (target == null) return 'That’s it. You played every note in order.';
  if (wrong !== null) {
    const direction = wrong > target ? 'left' : 'right';
    return 'You played ' + relativePitch(wrong) + '. Try a key to the ' + direction + '.';
  }
  if (unit.assessment) return offset ? 'Good. Keep going.' : unit.task;
  const finger = unit.fingers?.[offset];
  return 'Play ' + keyLabel(target) + (finger ? ' with finger ' + finger + (finger === 1 ? ' (thumb)' : '') : '') + '.';
}

export default function PianoIntro({ lesson }) {
  const { units, title, trebleClefPath } = lesson;
  const [state,setState] = useState(() => startLesson());
  const { index, offset, wrong, done } = state;
  const unit = units[index];
  const target = unit.notes[offset];
  const { subscribe } = usePianoMidi();
  const { play, silent } = usePracticeAudio(lesson.partials);
  const [muted,setMuted] = useState(false);
  const heading = useRef(null);
  const panel = useRef(null);
  useEffect(() => {
    const unsub = subscribe?.(event => {
      if (event.type === 'note_on' && event.velocity > 0) setState(s => playNote(s, event.note, units));
    });
    return () => unsub?.();
  }, [subscribe, units]);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    heading.current?.focus({preventScroll:true});
  }, [index,done]);
  const press = midi => {
    if (!muted) play(midi);
    setState(s => playNote(s, midi, units));
  };
  const last = index === units.length - 1;
  const doneHere = offset === unit.notes.length;
  const message = noteHint({unit,offset,wrong,target});

  return <section ref={panel} className="intro-piano" aria-label="Introduction to Piano">
    <div className="intro-piano__page">
      <header className="intro-piano__header">
        <Link to="..">Courses</Link>
        <span>Starter course</span>
        <strong>{title}</strong>
      </header>
      <div className="intro-piano__track" role="progressbar" aria-label="Course progress"
        aria-valuemin={0} aria-valuemax={units.length} aria-valuenow={index + (doneHere ? 1 : 0)}>
        {units.map((u,i) => <span key={u.id} className={i<index || i===index && doneHere ? 'filled' : i===index?'active':''} />)}
      </div>
      {done ? <div className="intro-piano__end">
        <div className="intro-piano__eyebrow">{units.length} of {units.length} · Practice complete</div>
        <h2 ref={heading} tabIndex={-1}>You played your first scale</h2>
        <p>You found middle C, read notes on the staff and played C major. Try it slowly tomorrow. Listen for an even beat as your thumb moves under your hand.</p>
        <p>This was a practice session. It leaves assigned lessons and grades unchanged.</p>
        <div className="intro-piano__actions">
          <button type="button" onClick={()=>setState(startLesson())}>Start again</button>
          <Link className="intro-piano__primary" to="..">Back to courses</Link>
        </div>
      </div> : <>
        <div className="intro-piano__lesson">
          <div className="intro-piano__copy">
            <div className="intro-piano__eyebrow">{index+1} of {units.length} · {unit.part}</div>
            <h2 ref={heading} tabIndex={-1}>{unit.title}</h2>
            <p>{unit.body}</p>
          </div>
          <div className="intro-piano__score">
            {unit.staff ? <Staff notes={unit.notes} offset={offset} trebleClefPath={trebleClefPath} /> :
              <div className="intro-piano__sequence" aria-label="Note sequence">
                {unit.notes.map((n,i)=><span key={i} data-state={i===offset?'target':i<offset?'played':'next'}>
                  {unit.fingers && <small>{unit.fingers[i]}</small>}
                  {unit.assessment && i>=offset ? '?' : noteLabel(n)}
                </span>)}
              </div>}
            <strong>{unit.task}</strong>
          </div>
        </div>
        <div className="intro-piano__instrument">
          <div className="intro-piano__readout">
            <p role="status" data-error={wrong!==null}>{message}</p>
            <span>{offset} / {unit.notes.length}</span>
          </div>
          <PracticeKeys unit={unit} target={target} wrong={wrong} onPlay={press} />
          <div className="intro-piano__options">
            <span>Tap a key or play a connected piano.</span>
            <button type="button" onClick={()=>setMuted(!muted)} disabled={silent}>{silent?'Audio unavailable':muted?'Turn sound on':'Mute sound'}</button>
          </div>
        </div>
        <div className="intro-piano__actions">
          <button type="button" disabled={!index} onClick={()=>setState(startLesson(index-1))}>Back</button>
          <button type="button" onClick={()=>setState(startLesson(index))}>Retry</button>
          <button type="button" className="intro-piano__primary" disabled={!doneHere} onClick={() => setState(current => advance(current, units))}>{last?'Finish':'Next'}</button>
        </div>
      </>}
      <StarterCredits className="intro-piano__credit" records={lesson.credits} />
    </div>
  </section>;
}
