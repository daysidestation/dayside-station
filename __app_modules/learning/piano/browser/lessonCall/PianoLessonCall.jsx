import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowsMaximize, IconArrowsMinimize, IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import { HOMELINE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { useCallLine } from '../../../../../__capabilities/calling/browser/public.mjs';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import wsService from '../../../../../frontend/src/services/WebSocketService.js';
import { fromMidi, readMessage } from '../../portable/lesson-call/messages.mjs';
import { usePianoMidi } from '../PianoKiosk/PianoMidiContext.jsx';
import { useKeepScreenAwake } from '../PianoKiosk/usePianoScreensaverHooks.js';
import { pickBuiltInMic } from '../PianoKiosk/modes/Test/effectAudit/micSelect.js';
import { Face, Keys, Voice } from './CallParts.jsx';
import { createKeyBoard } from './keyBoard.js';
import './lessonCall.scss';

const LessonContext = createContext({ active: false });
/** Whether a teacher is on the line, for the prompts and timers that wait for a lesson. */
// eslint-disable-next-line react-refresh/only-export-components
export const useLessonCall = () => useContext(LessonContext);

/** The caller repeats its ring every two seconds; one that stopped is over. */
const RING_STALE_MS = 6_000;
const SUSTAIN = 64;

/**
 * The tablet's own microphone, never a Bluetooth headset's. The speaker's echo is taken out; noise suppression
 * stays off because it hears a piano as noise.
 */
async function openMicrophone() {
  const wanted = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };
  const devices = navigator.mediaDevices;
  const id = pickBuiltInMic(await devices.enumerateDevices());
  try {
    return await devices.getUserMedia({ audio: { ...wanted, ...(id && { deviceId: { exact: id } }) } });
  } catch (error) {
    if (error.name !== 'OverconstrainedError' && error.name !== 'NotFoundError') throw error;
    return devices.getUserMedia({ audio: wanted });
  }
}

/**
 * A teacher's call on the piano's own page. The page stays as it is: a piano set to `drop-in` answers by itself, one
 * set to `ask` waits for Answer. `deviceId` is null on any browser that is not this piano's tablet, which then hears no call.
 */
export function PianoLessonCall({ deviceId, children }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-lesson-call' }), []);
  const { subscribe, subscribeRaw, playGuestNote, sendControlChange, notes } = usePianoMidi();
  const [ringing, setRinging] = useState(null);
  const [session, setSession] = useState(null);
  const [stream, setStream] = useState(null);
  const [micOn, setMicOn] = useState(true);
  const [micProblem, setMicProblem] = useState(false);
  const [small, setSmall] = useState(false);
  const [teacher, setTeacher] = useState({ camera: false, mic: true, sounding: false });
  const [theirs] = useState(createKeyBoard);
  const [mine] = useState(createKeyBoard);
  const teacherRef = useRef(teacher); teacherRef.current = teacher;
  const sessionRef = useRef(session); sessionRef.current = session;
  const joining = useRef(false);
  const over = useRef(null); // the call that just ended here: its last ring may still arrive

  const ask = useCallback(body => DaysideAPI(`api/v1/homeline/devices/${encodeURIComponent(deviceId)}/join-active`,
    { kind: 'lesson', ...body }, 'POST'), [deviceId]);
  const join = useCallback(async body => {
    if (joining.current || sessionRef.current) return;
    joining.current = true;
    try {
      const lease = await ask(body);
      if (!lease?.callId) return;
      logger.info('lesson-call.joined', { callId: lease.callId, rejoined: body?.rejoin === true });
      setRinging(null);
      setSmall(false);
      setMicOn(true);
      setSession({ ...lease, peerId: lease.tvPeerId, credential: lease.tvCredential, peerRevision: 0 });
      // Someone turned this screen off to play in peace. A lesson needs it, as a touch would.
      DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/screen/override`, {}, 'DELETE').catch(() => {});
    } catch (error) {
      logger.warn('lesson-call.join-failed', { reason: error.message });
    } finally { joining.current = false; }
  }, [ask, deviceId, logger]);

  useEffect(() => {
    if (!deviceId) return undefined;
    void join({ rejoin: true });
    const topic = HOMELINE_TOPIC(deviceId);
    return wsService.subscribe([topic], message => {
      if (message.type !== 'lesson-call' || sessionRef.current || message.callId === over.current) return;
      if (message.answer === 'drop-in') void join({});
      else setRinging({ callId: message.callId, name: message.name, at: Date.now() });
    });
  }, [deviceId, join]);
  useEffect(() => {
    if (!ringing) return undefined;
    const timer = setTimeout(() => setRinging(null), RING_STALE_MS);
    return () => clearTimeout(timer);
  }, [ringing]);

  const callId = session?.callId ?? null;
  useEffect(() => {
    if (!callId) return undefined;
    let gone = false, opened;
    setMicProblem(false);
    openMicrophone().then(value => {
      if (gone) { value.getTracks().forEach(track => track.stop()); return; }
      opened = value;
      setStream(value);
      logger.info('lesson-call.microphone', { label: value.getAudioTracks()[0]?.label });
    }).catch(error => {
      logger.warn('lesson-call.microphone-failed', { reason: error.name });
      if (!gone) setMicProblem(true);
    });
    return () => { gone = true; opened?.getTracks().forEach(track => track.stop()); setStream(null); };
  }, [callId, logger]);

  /** Every key the teacher holds here is let go: when the line drops, and when the teacher turns the sound off. */
  const release = useCallback(() => {
    for (const note of theirs.held()) playGuestNote(note, 0);
    if (teacherRef.current.sounding) sendControlChange(SUSTAIN, 0);
  }, [playGuestNote, sendControlChange, theirs]);

  const onMessage = useCallback(raw => {
    const message = readMessage(raw);
    if (!message) return;
    const { sounding } = teacherRef.current;
    if (message.type === 'note') {
      theirs.note(message.note, message.velocity);
      if (sounding) playGuestNote(message.note, message.velocity);
    } else if (message.type === 'pedal') {
      if (sounding) sendControlChange(SUSTAIN, message.value);
    } else {
      if (sounding && !message.sounding) release();
      teacherRef.current = message;
      theirs.replace(message.held);
      setTeacher(message);
    }
  }, [playGuestNote, release, sendControlChange, theirs]);

  const onEnd = useCallback(reason => {
    logger.info('lesson-call.ended', { callId: sessionRef.current?.callId, reason });
    over.current = sessionRef.current?.callId ?? null;
    setSession(null);
  }, [logger]);
  const audio = micOn ? stream?.getAudioTracks()[0] ?? null : null;
  const line = useCallLine({ role: 'tv', session, audio, onMessage, onEnd });
  const { live, sendMessage, hangUp } = line;

  const mic = Boolean(audio);
  useEffect(() => {
    if (!live) return;
    sendMessage({ type: 'state', held: [...notes.getSnapshot().activeNotes.keys()], camera: false, mic, sounding: false });
  }, [live, mic, notes, sendMessage]);

  useEffect(() => {
    if (!callId) return undefined;
    mine.replace([...notes.getSnapshot().activeNotes.keys()]);
    const stopNotes = subscribe(({ type, note, velocity }) => {
      const played = type === 'note_on' ? velocity : 0;
      mine.note(note, played);
      sendMessage({ type: 'note', note, velocity: played });
    });
    const stopRaw = subscribeRaw(({ data }) => {
      const message = fromMidi(data);
      if (message?.type === 'pedal') sendMessage(message);
    });
    return () => { stopNotes(); stopRaw(); mine.clear(); };
  }, [callId, mine, notes, sendMessage, subscribe, subscribeRaw]);

  useEffect(() => {
    if (!live) return undefined;
    return () => { release(); theirs.clear(); };
  }, [live, release, theirs]);

  // The page going away (a reload keeps the call; the station lets it go if the page does not come back).
  useKeepScreenAwake('lesson-call', Boolean(session || ringing));

  const leave = () => { hangUp('closed_on_piano'); onEnd('closed_here'); };
  const refuse = () => {
    over.current = ringing.callId;
    setRinging(null);
    ask({ decline: true }).catch(error => logger.warn('lesson-call.decline-failed', { reason: error.message }));
  };

  const active = Boolean(session);
  const value = useMemo(() => ({ active }), [active]);
  const name = session?.detail?.name ?? 'Your teacher';
  return <LessonContext.Provider value={value}>
    {children}
    {ringing && !session && <section className="lesson-call lesson-call--ring" role="alertdialog" aria-label="Lesson call">
      <strong>{ringing.name} is calling</strong>
      <button type="button" className="lesson-call__answer" onClick={() => join({})}><IconPhone aria-hidden="true" />Answer</button>
      <button type="button" onClick={refuse}><IconPhoneOff aria-hidden="true" />Not now</button>
    </section>}
    {session && <section className={`lesson-call ${small ? 'lesson-call--small' : 'lesson-call--full'}`} aria-label={`Lesson with ${name}`}>
      <header>
        <strong>{name}</strong>
        <span role="status">{live ? (teacher.mic ? 'On the line' : 'On the line, microphone off') : line.reconnecting ? 'Reconnecting' : 'Connecting'}</span>
        {micProblem && <span role="alert">The microphone did not open, so {name} cannot hear you.</span>}
        <button type="button" aria-pressed={!micOn} disabled={micProblem} onClick={() => setMicOn(on => !on)}>
          {mic ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
        <button type="button" onClick={() => setSmall(now => !now)}>
          {small ? <IconArrowsMaximize aria-hidden="true" /> : <IconArrowsMinimize aria-hidden="true" />}{small ? 'Larger' : 'Smaller'}</button>
        <button type="button" className="lesson-call__leave" onClick={leave}><IconPhoneOff aria-hidden="true" />Leave</button>
      </header>
      {teacher.camera && live && <Face stream={line.remoteStream} label={name} />}
      <figure><figcaption>{name}</figcaption><Keys board={theirs} label={`${name}'s keyboard`} /></figure>
      {!small && <figure><figcaption>You</figcaption><Keys board={mine} label="Your keyboard" /></figure>}
      <Voice stream={line.remoteStream} />
    </section>}
  </LessonContext.Provider>;
}
