import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { Level, useLevel } from '../../../../../__capabilities/calling/browser/public.mjs';
import CallConsole from '../../../../../__capabilities/calling/browser/console.mjs';
import { useCall, useCallReport } from '../../../../../__capabilities/calling/browser/session.mjs';
import { fromMidi, readMessage } from '../../portable/lesson-call/messages.mjs';
import { createScoreReader } from '../../portable/lesson-call/view.mjs';
import { lessonSound } from '../teacher/lessonInput.mjs';
import { Keys, Player } from './CallParts.jsx';
import { createKeyBoard } from './keyBoard.js';
import { StudentView } from './StudentView.jsx';
import { createTeacherMicrophone } from './teacherMicrophone.js';
import { useMidiKeyboards } from './useMidiKeyboards.js';
import './pianoTutor.scss';

/** What the caller offers: voice both ways, and room for the teacher's camera whenever it is switched on. */
const CHANNELS = [{ kind: 'audio', direction: 'sendrecv' }, { kind: 'video', direction: 'sendonly' }];
const NOTHING_SEEN = { view: null, documents: new Map() };
const words = {
  no_answer: 'The piano did not answer. Check that its tablet is on and showing the piano app.',
  closed: 'The call was ended at the piano.',
  lost: 'The connection to the piano was lost. Call again to go on.',
  unreachable: 'The piano answered, but this computer could not reach it. Both must be on the home network.',
  failed: 'The call could not be placed. Try again.',
};

/** The teacher's end of a call to a piano: the call's own console, with both keyboards and what the learner has open. */
export function PianoTutor({ place, calls, onDone, onDenied }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-tutor' }), []);
  const [voice] = useState(createTeacherMicrophone);
  const count = useRef({ sent: 0, heard: 0, views: 0, scores: 0 });
  const done = said => {
    const { sent, heard, views, scores, ...levels } = count.current;
    logger.info('piano-tutor.ended', { notesSent: sent, notesHeard: heard, views, scores, ...voice.counts(), ...levels });
    onDone(said);
  };
  return <CallConsole {...{ place, calls, onDenied, words }} faces={false} channels={CHANNELS} shapeMicrophone={voice.shape} onDone={done}>
    {() => <Keyboards voice={voice} count={count} />}
  </CallConsole>;
}

function Keyboards({ voice, count }) {
  const { callId, live, sendDirect, listenDirect } = useCall();
  const { report } = useCallReport();
  const [sounding, setSounding] = useState(true);
  const [here, setHere] = useState(false);
  const [student, setStudent] = useState({ speaker: null });
  const [touch, setTouch] = useLevel('piano.lesson-call.touch'); // how hard the teacher's keys strike there
  const [seen, setSeen] = useState(NOTHING_SEEN);
  const [readScore] = useState(createScoreReader);
  const [mine] = useState(createKeyBoard);
  const [theirs] = useState(createKeyBoard);
  const [speaker] = useState(lessonSound);
  useEffect(() => listenDirect(raw => {
    const heard = readMessage(raw);
    if (heard?.type === 'note') { theirs.note(heard.note, heard.velocity); if (heard.velocity) count.current.heard += 1; }
    if (heard?.type === 'state') { theirs.replace(heard.held); setStudent(heard); }
    if (heard?.type === 'score') {
      const whole = readScore(heard);
      if (whole) { count.current.scores += 1; setSeen(now => ({ ...now, documents: new Map([[whole.id, whole.document]]) })); }
    }
    if (heard?.type === 'view') { count.current.views += 1; setSeen(now => ({ ...now, view: heard.view, at: performance.now() })); }
  }), [count, listenDirect, readScore, theirs]);

  const play = useCallback(played => {
    if (!played) return;
    if (played.type === 'note') {
      mine.note(played.note, played.velocity);
      if (played.velocity) count.current.sent += 1;
      if (here) speaker.sound(played.note, played.velocity);
    }
    sendDirect(played.type === 'note' && played.velocity ? { ...played, velocity: Math.max(1, Math.round(played.velocity * touch / 100)) } : played);
  }, [here, mine, sendDirect, speaker, touch]);
  // A MIDI keyboard makes its own sound in this room, which the microphone would send as well.
  const midi = useMidiKeyboards(useCallback(data => {
    const played = fromMidi(data);
    if (played?.type === 'note') voice.note(played.note, played.velocity);
    if (played?.type === 'pedal') voice.pedal(played.value);
    play(played);
  }, [play, voice]));
  useEffect(() => voice.follow(sounding), [sounding, voice]);
  useEffect(() => () => voice.close(), [voice]);

  Object.assign(count.current, { callId, touch, speakerThere: student.speaker });
  useEffect(() => {
    if (live) sendDirect({ type: 'state', held: mine.held(), sounding });
    else theirs.clear();
  }, [live, mine, sendDirect, sounding, theirs]);

  // Opened with the press on Call, which is what lets this page make a sound and ask for the keyboard.
  const connect = useRef(midi.connect); connect.current = midi.connect;
  useEffect(() => {
    speaker.enable();
    void connect.current();
    return () => speaker.close();
  }, [speaker]);

  const keyboard = { idle: 'Connecting your keyboard', asking: 'Allow your MIDI keyboard in the browser', refused: 'MIDI is blocked in this browser. Play the keys on the screen, or allow MIDI and call again.',
    unsupported: 'This browser has no MIDI. Play the keys on the screen, or use Chrome.',
    ready: midi.names.join(', ') || 'Plug in your MIDI keyboard, or play the keys on the screen.' }[midi.status];
  return <div className="piano-tutor piano-tutor--call" role="group" aria-label="The two pianos">
    {live && student.speaker === false && <p role="alert">The piano’s speaker is not connected, so they cannot hear you.</p>}
    {live && <StudentView {...seen} onVideo={request => sendDirect({ type: 'video', ...request })} />}
    <figure>
      <figcaption><Player player="student">At the piano</Player>{live && report?.answered && !report.mic && <span>Their microphone is off</span>}</figcaption>
      <Keys player="student" board={theirs} label="Keys played at the piano" />
    </figure>
    <figure>
      <figcaption><Player player="teacher">You</Player><span>{keyboard}</span>
        <Level label="Your keys there" value={touch} disabled={!sounding} onChange={setTouch} />
        <Button variant="secondary" density="compact" aria-pressed={sounding} onClick={() => setSounding(now => !now)}>
          {sounding ? <IconVolume aria-hidden="true" size={18} /> : <IconVolumeOff aria-hidden="true" size={18} />} {sounding ? 'Sounds on their piano' : 'Only lights their keys'}</Button>
        <Button variant="secondary" density="compact" aria-pressed={here} onClick={() => { speaker.enable(); setHere(now => !now); }}>
          {here ? <IconVolume aria-hidden="true" size={18} /> : <IconVolumeOff aria-hidden="true" size={18} />} {here ? 'Sounds here' : 'No sound here'}</Button>
      </figcaption>
      <Keys player="teacher" board={mine} label="Your keys" onNoteOn={(note, velocity) => play({ type: 'note', note, velocity })}
        onNoteOff={note => play({ type: 'note', note, velocity: 0 })} />
    </figure>
  </div>;
}
