import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowsMaximize, IconArrowsMinimize, IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import { HOMELINE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { Face, Level, useCallLine, useLevel, Voice } from '../../../../../__capabilities/calling/browser/public.mjs';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import wsService from '../../../../../frontend/src/services/WebSocketService.js';
import { fromMidi, readMessage } from '../../portable/lesson-call/messages.mjs';
import { scoreParts } from '../../portable/lesson-call/view.mjs';
import { checkBridgeMediaVolume } from '../PianoKiosk/bridgeAudioVolume.js';
import { usePianoMidi } from '../PianoKiosk/PianoMidiContext.jsx';
import { useKeepScreenAwake } from '../PianoKiosk/usePianoScreensaverHooks.js';
import { studentView } from '../studentView.js';
import { Keys, Player } from './CallParts.jsx';
import { createKeyBoard } from './keyBoard.js';
import { openRoomMicrophone } from './roomMicrophone.js';
import './lessonCall.scss';

const LessonContext = createContext({ active: false });
/** Whether a teacher is on the line, for the prompts and timers that wait for a lesson. */
// eslint-disable-next-line react-refresh/only-export-components
export const useLessonCall = () => useContext(LessonContext);

/** The caller repeats its ring every two seconds; one that stopped is over. */
const RING_STALE_MS = 6_000;
/** How often the tablet's speaker is looked at during a call. */
const SPEAKER_CHECK_MS = 15_000;
/** Android's own sound modes for a phone call: the page's sound has then left the Bluetooth speaker. */
const PHONE_SOUND = new Set([2, 3]);

/**
 * A teacher's call on the piano's own page. The page stays as it is: a piano set to `drop-in` answers by itself, one
 * set to `ask` waits for Answer. `deviceId` is null on any browser that is not this piano's tablet, which then hears no call.
 */
export function PianoLessonCall({ deviceId, children }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-lesson-call' }), []);
  const { subscribe, subscribeRaw, playGuestNote, playGuestPedal, guestReport, notes } = usePianoMidi();
  const [ringing, setRinging] = useState(null);
  const [session, setSession] = useState(null);
  const [microphone, setMicrophone] = useState(null);
  const [voice, setVoice] = useLevel('piano.lesson-call.voice');
  const [speaker, setSpeaker] = useState(null); // whether the call comes out of the piano's speaker; null: this browser cannot say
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
      // Beside music or a video the call docks at the bottom, so the learner keeps the page they were on.
      const shown = studentView.getSnapshot();
      setSmall(Boolean(shown?.musicXml) || shown?.kind === 'video');
      // The teacher has their attention: a video waits, until one of them plays it. A reload keeps what they chose.
      if (body?.rejoin !== true && shown?.playing && studentView.askVideo({ do: 'pause' })) logger.info('lesson-call.video-paused', { callId: lease.callId, contentId: shown.contentId, position: Math.round(shown.position) });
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
  const levels = useRef({}); levels.current = { voice, speaker, ducks: microphone?.ducks() ?? 0 };
  useEffect(() => {
    if (!callId) return undefined;
    let gone = false, opened;
    setMicProblem(false);
    openRoomMicrophone().then(value => {
      if (gone) { value.close(); return; }
      opened = value;
      setMicrophone(value);
      logger.info('lesson-call.microphone', { callId, label: value.label, ducking: value.ducking });
    }).catch(error => {
      logger.warn('lesson-call.microphone-failed', { reason: error.name });
      if (!gone) setMicProblem(true);
    });
    return () => { gone = true; opened?.close(); setMicrophone(null); };
  }, [callId, logger]);

  /** Every key the teacher holds here is let go: when the line drops, and when the teacher turns the sound off. */
  const release = useCallback(() => {
    for (const note of theirs.held()) playGuestNote(note, 0);
    if (teacherRef.current.sounding) playGuestPedal(0);
  }, [playGuestNote, playGuestPedal, theirs]);

  const onMessage = useCallback(raw => {
    const message = readMessage(raw);
    if (!message) return;
    const { sounding } = teacherRef.current;
    if (message.type === 'note') {
      theirs.note(message.note, message.velocity);
      if (sounding) playGuestNote(message.note, message.velocity);
    } else if (message.type === 'pedal') {
      if (sounding) playGuestPedal(message.value);
    } else if (message.type === 'video') {
      const done = studentView.askVideo(message);
      logger.info('lesson-call.video', { callId: sessionRef.current?.callId, do: message.do, to: message.to ?? null, contentId: message.contentId, done });
    } else if (message.type === 'set') {
      setVoice(message.voice);
    } else if (message.type === 'state') {
      if (sounding && !message.sounding) release();
      teacherRef.current = message;
      theirs.replace(message.held);
      setTeacher(message);
    }
  }, [logger, playGuestNote, playGuestPedal, release, setVoice, theirs]);

  const onEnd = useCallback(reason => {
    logger.info('lesson-call.ended', { callId: sessionRef.current?.callId, reason });
    over.current = sessionRef.current?.callId ?? null;
    setSession(null);
  }, [logger]);
  const audio = micOn ? microphone?.track ?? null : null;
  const line = useCallLine({ role: 'tv', session, audio, onMessage, onEnd });
  const { live, sendMessage, hangUp } = line;

  const mic = Boolean(audio);
  useEffect(() => {
    if (!live) return;
    sendMessage({ type: 'state', held: [...notes.getSnapshot().activeNotes.keys()], camera: false, mic, sounding: false, voice, speaker });
  }, [live, mic, notes, sendMessage, speaker, voice]);

  // The teacher's voice from the speaker is kept out of the microphone.
  useEffect(() => { microphone?.listen(line.remoteStream); }, [line.remoteStream, microphone]);

  // Which way the sound goes out. Looked at again after the microphone opens, which is what could move it.
  useEffect(() => {
    if (!callId) return undefined;
    let gone = false, told;
    const look = async () => {
      const output = await checkBridgeMediaVolume();
      if (gone) return;
      const phoneSound = PHONE_SOUND.has(output.audioMode);
      const right = output.available ? output.routeOk && !output.silent && !phoneSound : null;
      setSpeaker(right);
      const now = JSON.stringify([right, output.audioMode, output.musicIndex]);
      if (now === told) return;
      told = now;
      logger[right === false ? 'warn' : 'info']('lesson-call.speaker', { callId, right, bluetooth: output.routeOk ?? null, phoneSound,
        audioMode: output.audioMode ?? null, volume: output.musicIndex ?? null, volumeMax: output.musicMax ?? null, ...(output.error && { error: output.error }) });
    };
    void look();
    const soon = setTimeout(look, 3_000), timer = setInterval(look, SPEAKER_CHECK_MS);
    return () => { gone = true; clearTimeout(soon); clearInterval(timer); };
  }, [callId, logger, microphone]);

  // What the learner has open, drawn again on the teacher's page: the document once, then each move.
  useEffect(() => {
    if (!live) return undefined;
    let sent = null, number = 0, name = null;
    const tell = () => {
      const { musicXml, ...view } = studentView.getSnapshot() ?? {};
      if (musicXml && musicXml !== sent) {
        const parts = scoreParts(`score-${number += 1}`, musicXml);
        sent = musicXml;
        name = parts?.[0].id ?? null;
        parts?.forEach(sendMessage);
        logger.info('lesson-call.score-sent', { callId, title: view.title ?? null, chars: musicXml.length, parts: parts?.length ?? 0 });
      }
      sendMessage({ type: 'view', view: { ...view, ...(musicXml && { score: name }) } });
    };
    tell();
    return studentView.subscribe(tell);
  }, [callId, live, logger, sendMessage]);

  useEffect(() => {
    if (!callId) return undefined;
    mine.replace([...notes.getSnapshot().activeNotes.keys()]);
    guestReport(); // counted from here
    let learnerNotes = 0;
    const stopNotes = subscribe(({ type, note, velocity }) => {
      const played = type === 'note_on' ? velocity : 0;
      if (played) learnerNotes += 1;
      mine.note(note, played);
      sendMessage({ type: 'note', note, velocity: played });
    });
    const stopRaw = subscribeRaw(({ data }) => {
      const message = fromMidi(data);
      if (message?.type === 'pedal') sendMessage(message);
    });
    return () => {
      stopNotes(); stopRaw(); mine.clear();
      // Whose notes were whose. `unreturned` with a sounding teacher means the piano did not send them back in time to be known.
      const { played, returned, late, slowestMs, unreturned, waiting } = guestReport();
      logger.info('lesson-call.summary', { callId, learnerNotes, teacherNotes: played, returned, late, slowestMs, unreturned: unreturned + waiting,
        ...levels.current });
    };
  }, [callId, guestReport, logger, mine, notes, sendMessage, subscribe, subscribeRaw]);

  useEffect(() => {
    if (!live) return undefined;
    return () => { release(); theirs.clear(); };
  }, [live, release, theirs]);

  // The page going away (a reload keeps the call; the station lets it go if the page does not come back).
  useKeepScreenAwake('lesson-call', Boolean(session || ringing));

  const leave = () => { hangUp('closed'); onEnd('closed_here'); };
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
        {speaker === false && <span role="alert">The speaker is not connected, so you cannot hear {name}.</span>}
        {micProblem && <span role="alert">The microphone did not open, so {name} cannot hear you.</span>}
        <Level label={`${name}’s voice`} value={voice} onChange={setVoice} />
        <button type="button" aria-pressed={!micOn} disabled={micProblem} onClick={() => setMicOn(on => !on)}>
          {mic ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
        <button type="button" onClick={() => setSmall(now => !now)}>
          {small ? <IconArrowsMaximize aria-hidden="true" /> : <IconArrowsMinimize aria-hidden="true" />}{small ? 'Larger' : 'Smaller'}</button>
        <button type="button" className="lesson-call__leave" onClick={leave}><IconPhoneOff aria-hidden="true" />Leave</button>
      </header>
      {teacher.camera && live && <Face stream={line.remoteStream} label={name} />}
      <figure><figcaption><Player player="teacher">{name}</Player></figcaption><Keys player="teacher" board={theirs} label={`${name}'s keyboard`} /></figure>
      {!small && <figure><figcaption><Player player="student">You</Player></figcaption><Keys player="student" board={mine} label="Your keyboard" /></figure>}
      <Voice stream={line.remoteStream} level={voice} onBlocked={() => logger.warn('lesson-call.voice-blocked', { callId })} />
    </section>}
  </LessonContext.Provider>;
}
