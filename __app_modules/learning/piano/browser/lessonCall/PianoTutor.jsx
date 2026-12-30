import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconMicrophone, IconMicrophoneOff, IconPhoneOff, IconPiano, IconPhone, IconVideo, IconVideoOff, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useCallLine } from '../../../../../__capabilities/calling/browser/public.mjs';
import { fromMidi, readMessage } from '../../portable/lesson-call/messages.mjs';
import { createScoreReader } from '../../portable/lesson-call/view.mjs';
import { lessonSound } from '../teacher/lessonInput.mjs';
import { Face, Keys, Level, Player, useLevel, Voice } from './CallParts.jsx';
import { createKeyBoard } from './keyBoard.js';
import { StudentView } from './StudentView.jsx';
import { useMidiKeyboards } from './useMidiKeyboards.js';
import './pianoTutor.scss';

/** What the caller offers: voice both ways, and room for the teacher's camera whenever it is switched on. */
const CHANNELS = [{ kind: 'audio', direction: 'sendrecv' }, { kind: 'video', direction: 'sendonly' }];
/** The piano answered; the two still have to find each other. */
const CONNECT_WITHIN_MS = 25_000;
/** The piano's answer to an older move of the slider does not pull it back while it is being moved. */
const SETTLE_MS = 600;
const NOTHING_SEEN = { view: null, documents: new Map() };

const endings = {
  declined: 'Not now, they said. Try again later.',
  no_answer: 'The piano did not answer. Check that its tablet is on and showing the piano app.',
  closed_on_piano: 'The call was ended at the piano.',
  lost: 'The connection to the piano was lost. Call again to go on.',
  unreachable: 'The piano answered, but this computer could not reach it. Both must be on the home network.',
  failed: 'The call could not be placed. Try again.',
};
const id = prefix => prefix + '-' + crypto.randomUUID();
const stop = stream => stream?.getTracks().forEach(track => track.stop());

/**
 * The teacher's end of a call to a piano. `calls`: `start`, `ring` and `end`, which answer null when access has ended.
 */
export function PianoTutor({ pianos, calls, onDenied, onChanged }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-tutor' }), []);
  const [piano, setPiano] = useState(null);
  const [session, setSession] = useState(null);
  const [answeredCall, setAnswered] = useState(null);
  const [message, setMessage] = useState('');
  const [microphone, setMicrophone] = useState(null);
  const [camera, setCamera] = useState(null);
  const [muted, setMuted] = useState(false);
  const [sounding, setSounding] = useState(true);
  const [here, setHere] = useState(false);
  const [problem, setProblem] = useState('');
  const [student, setStudent] = useState({ mic: false });
  const [hear, setHear] = useLevel('piano.lesson-call.hear'); // how loud they are here
  const [touch, setTouch] = useLevel('piano.lesson-call.touch'); // how hard the teacher's keys strike there
  const [moved, setMoved] = useState(null); // how loud the teacher just asked to be there; the piano keeps the level
  const [seen, setSeen] = useState(NOTHING_SEEN);
  const [readScore] = useState(createScoreReader);
  const [mine] = useState(createKeyBoard);
  const [theirs] = useState(createKeyBoard);
  const [speaker] = useState(lessonSound);
  const run = useRef(null); // what this call holds, so that it can always be let go
  const lineRef = useRef(null);

  const finish = useCallback(reason => {
    const current = run.current;
    if (!current) return;
    run.current = null;
    logger.info('piano-tutor.ended', { callId: current.callId ?? null, reason, notesSent: current.sent ?? 0, notesHeard: current.heard ?? 0,
      views: current.views ?? 0, scores: current.scores ?? 0, ...levels.current });
    if (current.callId) {
      if (reason !== 'closed_on_piano') lineRef.current?.hangUp('instructor_left');
      calls.end({ callId: current.callId }).catch(error => logger.warn('piano-tutor.end-failed', { reason: error.message }));
    }
    stop(current.microphone);
    stop(current.camera);
    setMicrophone(null); setCamera(null); setSession(null); setPiano(null); setProblem('');
    setMessage(endings[reason] ?? ''); setSeen(NOTHING_SEEN); setMoved(null); setStudent({ mic: false });
    mine.clear(); theirs.clear();
    onChanged?.();
  }, [calls, logger, mine, onChanged, theirs]);

  const audio = muted ? null : microphone?.getAudioTracks()[0] ?? null;
  const video = camera?.getVideoTracks()[0] ?? null;
  const line = useCallLine({ role: 'phone', session, audio, video, channels: CHANNELS,
    onEnd: finish,
    onMessage: useCallback(raw => {
      const heard = readMessage(raw);
      const current = run.current ?? {};
      if (heard?.type === 'note') { theirs.note(heard.note, heard.velocity); if (heard.velocity) current.heard = (current.heard ?? 0) + 1; }
      if (heard?.type === 'state') {
        theirs.replace(heard.held); setStudent(heard);
      }
      if (heard?.type === 'score') {
        const whole = readScore(heard);
        if (whole) { current.scores = (current.scores ?? 0) + 1; setSeen(now => ({ ...now, documents: new Map([[whole.id, whole.document]]) })); }
      }
      if (heard?.type === 'view') { current.views = (current.views ?? 0) + 1; setSeen(now => ({ ...now, view: heard.view })); }
    }, [readScore, theirs]) });
  lineRef.current = line;
  const { live, sendMessage } = line;

  const play = useCallback(played => {
    if (!played || !run.current) return;
    if (played.type === 'note') {
      mine.note(played.note, played.velocity);
      if (played.velocity) run.current.sent = (run.current.sent ?? 0) + 1;
      if (here) speaker.sound(played.note, played.velocity);
    }
    sendMessage(played.type === 'note' && played.velocity ? { ...played, velocity: Math.max(1, Math.round(played.velocity * touch / 100)) } : played);
  }, [here, mine, sendMessage, speaker, touch]);
  const midi = useMidiKeyboards(useCallback(data => play(fromMidi(data)), [play]));

  const voiceThere = moved ?? student.voice ?? null;
  const levels = useRef({}); levels.current = { hear, touch, voiceThere, speakerThere: student.speaker ?? null };
  const changeVoiceThere = voice => { setMoved(voice); sendMessage({ type: 'set', voice }); };
  useEffect(() => {
    if (moved === null) return undefined;
    const timer = setTimeout(() => setMoved(null), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [moved]);

  const withCamera = Boolean(video), withVoice = Boolean(audio);
  useEffect(() => {
    if (live) sendMessage({ type: 'state', held: mine.held(), camera: withCamera, mic: withVoice, sounding });
    else theirs.clear();
  }, [live, mine, sendMessage, sounding, theirs, withCamera, withVoice]);

  const answered = Boolean(session) && answeredCall === session.callId;
  useEffect(() => {
    if (!answered || live || line.reconnecting) return undefined;
    const timer = setTimeout(() => finish('unreachable'), CONNECT_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [answered, finish, line.reconnecting, live]);

  useEffect(() => {
    const leave = () => finish('left');
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, [finish]);
  useEffect(() => () => speaker.close(), [speaker]);

  async function call(target) {
    if (run.current) return;
    const current = run.current = {};
    const mineStill = () => run.current === current;
    setPiano(target); setMessage(''); setProblem(''); setMuted(false);
    speaker.enable();
    void midi.connect();
    try {
      current.microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mineStill()) { stop(current.microphone); return; }
      setMicrophone(current.microphone);
    } catch (error) {
      // The lesson still works by its notes, and the person sees why they are not heard.
      logger.warn('piano-tutor.microphone-failed', { reason: error.name });
      if (!mineStill()) return;
      setProblem('Your microphone did not open, so they cannot hear you. Allow it in the browser and call again.');
    }
    try {
      const lease = await calls.start({ deviceId: target.id, attemptId: id('attempt'), peerId: id('phone') });
      if (lease?.callId) current.callId = lease.callId;
      if (!mineStill()) { if (lease?.callId) await calls.end({ callId: lease.callId }); return; }
      if (!lease) { finish('left'); onDenied(); return; }
      if (lease.error) { finish('left'); setMessage(lease.error); return; }
      logger.info('piano-tutor.calling', { callId: lease.callId, deviceId: target.id });
      setSession({ ...lease, peerRevision: 0 });
      const result = await calls.ring({ callId: lease.callId });
      if (!mineStill()) return;
      if (!result) { finish('left'); onDenied(); return; }
      if (!result.answered) { finish(Object.hasOwn(endings, result.reason) ? result.reason : 'failed'); return; }
      setAnswered(lease.callId);
    } catch (error) {
      logger.warn('piano-tutor.failed', { deviceId: target.id, reason: error.message });
      if (mineStill()) finish('failed');
    }
  }

  async function switchCamera() {
    const current = run.current;
    if (camera) { stop(camera); current.camera = null; setCamera(null); return; }
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (run.current !== current) { stop(opened); return; }
      current.camera = opened;
      setCamera(opened); setProblem('');
    } catch (error) {
      logger.warn('piano-tutor.camera-failed', { reason: error.name });
      setProblem('Your camera did not open. Allow it in the browser and try again.');
    }
  }

  if (!piano) return <section className="piano-tutor">
    <h3>Call a piano</h3>
    {pianos.length ? <ul>{pianos.map(row => <li key={row.id} className="instruct-line">
      <span className="piano-tutor__piano"><IconPiano aria-hidden="true" size={28} />
        <span><strong>{row.name}</strong>{row.location && row.location !== row.name && <small>{row.location}</small>}</span></span>
      <Button density="compact" disabled={row.busy} onClick={() => call(row)}><IconPhone aria-hidden="true" size={18} /> {row.busy ? 'In a call' : 'Call'}</Button>
    </li>)}</ul> : <p>No piano in the house takes a lesson call.</p>}
    {message && <p role="status">{message}</p>}
  </section>;

  const keyboard = { idle: 'Connecting your keyboard', asking: 'Allow your MIDI keyboard in the browser', refused: 'MIDI is blocked in this browser. Play the keys on the screen, or allow MIDI and call again.',
    unsupported: 'This browser has no MIDI. Play the keys on the screen, or use Chrome.',
    ready: midi.names.join(', ') || 'Plug in your MIDI keyboard, or play the keys on the screen.' }[midi.status];
  return <section className="piano-tutor piano-tutor--call" aria-label={'Lesson at ' + piano.name}>
    <header>
      <h3>{piano.name}</h3>
      <span role="status">{live ? 'On the line' : line.reconnecting ? 'Reconnecting' : answered ? 'Connecting' : 'Calling'}</span>
      <Button variant="secondary" density="compact" aria-pressed={muted} disabled={!microphone} onClick={() => setMuted(now => !now)}>
        {audio ? <IconMicrophone aria-hidden="true" size={18} /> : <IconMicrophoneOff aria-hidden="true" size={18} />} {muted ? 'Unmute' : 'Mute'}</Button>
      <Button variant="secondary" density="compact" aria-pressed={withCamera} onClick={switchCamera}>
        {withCamera ? <IconVideoOff aria-hidden="true" size={18} /> : <IconVideo aria-hidden="true" size={18} />} {withCamera ? 'Stop camera' : 'Show my face'}</Button>
      <Button tone="danger" variant="secondary" density="compact" onClick={() => finish('left')}><IconPhoneOff aria-hidden="true" size={18} /> End call</Button>
    </header>
    {problem && <p role="alert">{problem}</p>}
    {live && student.speaker === false && <p role="alert">The piano’s speaker is not connected, so they cannot hear you.</p>}
    {live && <StudentView {...seen} />}
    <figure>
      <figcaption><Player player="student">At the piano</Player>{live && !student.mic && <span>Their microphone is off</span>}
        <Level label="Their sound here" value={hear} onChange={setHear} /></figcaption>
      <Keys player="student" board={theirs} label="Keys played at the piano" />
    </figure>
    <figure>
      <figcaption><Player player="teacher">You</Player><span>{keyboard}</span>
        <Level label="Your voice there" value={voiceThere ?? 100} disabled={!live || voiceThere === null} onChange={changeVoiceThere} />
        <Level label="Your keys there" value={touch} disabled={!sounding} onChange={setTouch} />
        <Button variant="secondary" density="compact" aria-pressed={sounding} onClick={() => setSounding(now => !now)}>
          {sounding ? <IconVolume aria-hidden="true" size={18} /> : <IconVolumeOff aria-hidden="true" size={18} />} {sounding ? 'Sounds on their piano' : 'Only lights their keys'}</Button>
        <Button variant="secondary" density="compact" aria-pressed={here} onClick={() => { speaker.enable(); setHere(now => !now); }}>
          {here ? <IconVolume aria-hidden="true" size={18} /> : <IconVolumeOff aria-hidden="true" size={18} />} {here ? 'Sounds here' : 'No sound here'}</Button>
      </figcaption>
      <Keys player="teacher" board={mine} label="Your keys" onNoteOn={(note, velocity) => play({ type: 'note', note, velocity })}
        onNoteOff={note => play({ type: 'note', note, velocity: 0 })} />
    </figure>
    {camera && <Face stream={camera} label="Your camera" mirrored />}
    <Voice stream={line.remoteStream} level={hear} onBlocked={() => logger.warn('piano-tutor.voice-blocked', { callId: session?.callId ?? null })} />
  </section>;
}
