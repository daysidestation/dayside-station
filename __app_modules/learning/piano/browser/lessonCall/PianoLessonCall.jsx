import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowsMaximize, IconArrowsMinimize, IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { InCall, OpenPageCalls, useCall, useCallHost, useSpeaking } from '../../../../../__capabilities/calling/browser/session.mjs';
import { CallVideo, Level } from '../../../../../__capabilities/calling/browser/public.mjs';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { fromMidi, readMessage } from '../../portable/lesson-call/messages.mjs';
import { scoreParts } from '../../portable/lesson-call/view.mjs';
import { checkBridgeMediaVolume } from '../PianoKiosk/bridgeAudioVolume.js';
import { usePianoMidi } from '../PianoKiosk/PianoMidiContext.jsx';
import { useKeepScreenAwake } from '../PianoKiosk/usePianoScreensaverHooks.js';
import { studentView } from '../studentView.js';
import { Keys, Player } from './CallParts.jsx';
import { createKeyBoard } from './keyBoard.js';
import { useRoomMicrophone } from './useRoomMicrophone.js';
import './lessonCall.scss';

const JoinedCall = lazy(() => import('../../../../../__capabilities/calling/browser/shell.mjs').then(module => ({ default: module.JoinedCall })));
const LessonContext = createContext({ active: false });
/** Whether a teacher is on the line, for the prompts and timers that wait for a lesson. */
// eslint-disable-next-line react-refresh/only-export-components
export const useLessonCall = () => useContext(LessonContext);

/** How often the tablet's speaker is looked at during a call. */
const SPEAKER_CHECK_MS = 15_000;
/** Android's own sound modes for a phone call: the page's sound has then left the Bluetooth speaker. */
const PHONE_SOUND = new Set([2, 3]);

/**
 * A teacher's call on the piano's own page. The page stays as it is: a piano set to `drop-in` answers by itself, one
 * set to `ask` waits for Answer. `deviceId` is null on any browser that is not this piano's tablet, which then hears no call.
 */
export function PianoLessonCall({ deviceId, children }) {
  return <OpenPageCalls kind="lesson" deviceId={deviceId}
    renderRing={({ name, answer, refuse }) => <section className="lesson-call lesson-call--ring" role="alertdialog" aria-label="Lesson call">
      <strong>{name} is calling</strong>
      <button type="button" className="lesson-call__answer" onClick={answer}><IconPhone aria-hidden="true" />Answer</button>
      <button type="button" onClick={refuse}><IconPhoneOff aria-hidden="true" />Not now</button>
    </section>}
    renderCall={({ lease, rejoin, clear }) => <Suspense fallback={null}>
      <JoinedCall key={lease.callId} kind="lesson" lease={lease} deviceId={deviceId} clear={clear} useCapture={useRoomMicrophone}
        about={rejoin ? 'rejoined' : 'new'} />
    </Suspense>}>
    {({ active, ringing }) => <PianoPage active={active} ringing={ringing} deviceId={deviceId}>{children}</PianoPage>}
  </OpenPageCalls>;
}

/** The call never covers the piano: its page has room for the teacher beside whatever is open. */
const ROOM = Object.freeze({ main: false, compact: true });

function PianoPage({ active, ringing, deviceId, children }) {
  useKeepScreenAwake('lesson-call', active || ringing);
  useCallHost({ app: 'piano', places: ROOM, canShell: false });
  const value = useMemo(() => ({ active }), [active]);
  return <LessonContext.Provider value={value}>
    {children}
    <InCall>{call => <Lesson {...call} rejoin={call.about === 'rejoined'} deviceId={deviceId} />}</InCall>
  </LessonContext.Provider>;
}

/** The teacher's portrait, or their picture while their camera is on. Only this reads the voice. */
function Teacher({ name, person, stream }) {
  const speaking = useSpeaking() || undefined;
  if (stream) return <div className="lesson-call__picture" data-speaking={speaking}><CallVideo stream={stream} label={name} /></div>;
  return person ? <span className="lesson-call__portrait" data-speaking={speaking} aria-hidden="true"><ProfileAvatar id={person} name={name} size={128} /></span> : null;
}

function Lesson({ deviceId, rejoin, name, person, voice, setVoice }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-lesson-call' }), []);
  const line = useCall();
  const { callId, live, listenDirect, sendDirect, leave, callerMedia, micOn, setMicOn, capture } = line;
  const { subscribe, subscribeRaw, playGuestNote, playGuestPedal, guestReport, notes } = usePianoMidi();
  const [speaker, setSpeaker] = useState(null); // whether the call comes out of the piano's speaker; null: this browser cannot say
  const [small, setSmall] = useState(() => {
    const shown = studentView.getSnapshot();
    return Boolean(shown?.musicXml) || shown?.kind === 'video';
  });
  const [theirs] = useState(createKeyBoard);
  const [mine] = useState(createKeyBoard);
  const teacherRef = useRef({ sounding: false });
  const joined = useRef(false);
  useEffect(() => {
    if (!callId || joined.current) return;
    joined.current = true;
    logger.info('lesson-call.joined', { callId, rejoined: rejoin });
    // Pause for a new lesson. A reload keeps the learner's playback choice.
    const shown = studentView.getSnapshot();
    if (!rejoin && shown?.playing && studentView.askVideo({ do: 'pause' })) {
      logger.info('lesson-call.video-paused', { callId, contentId: shown.contentId, position: Math.round(shown.position) });
    }
    DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/screen/override`, {}, 'DELETE').catch(() => {});
  }, [callId, deviceId, logger, rejoin]);

  const levels = useRef({}); levels.current = { voice, speaker };

  /** Every key the teacher holds here is let go: when the line drops, and when the teacher turns the sound off. */
  const release = useCallback(() => {
    for (const note of theirs.held()) playGuestNote(note, 0);
    if (teacherRef.current.sounding) playGuestPedal(0);
  }, [playGuestNote, playGuestPedal, theirs]);

  useEffect(() => listenDirect(raw => {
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
      logger.info('lesson-call.video', { callId, do: message.do, to: message.to ?? null, contentId: message.contentId, done });
    } else if (message.type === 'state') {
      if (sounding && !message.sounding) release();
      teacherRef.current = message;
      theirs.replace(message.held);
    }
  }), [callId, listenDirect, logger, playGuestNote, playGuestPedal, release, theirs]);

  useEffect(() => {
    if (live) sendDirect({ type: 'state', held: [...notes.getSnapshot().activeNotes.keys()], sounding: false, speaker });
  }, [live, notes, sendDirect, speaker]);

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
  }, [callId, capture.voice, logger]);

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
        parts?.forEach(sendDirect);
        logger.info('lesson-call.score-sent', { callId, title: view.title ?? null, chars: musicXml.length, parts: parts?.length ?? 0 });
      }
      sendDirect({ type: 'view', view: { ...view, ...(musicXml && { score: name }) } });
    };
    tell();
    return studentView.subscribe(tell);
  }, [callId, live, logger, sendDirect]);

  useEffect(() => {
    if (!callId) return undefined;
    mine.replace([...notes.getSnapshot().activeNotes.keys()]);
    guestReport(); // counted from here
    let learnerNotes = 0;
    const stopNotes = subscribe(({ type, note, velocity }) => {
      const played = type === 'note_on' ? velocity : 0;
      if (played) learnerNotes += 1;
      mine.note(note, played);
      sendDirect({ type: 'note', note, velocity: played });
    });
    const stopRaw = subscribeRaw(({ data }) => {
      const message = fromMidi(data);
      if (message?.type === 'pedal') sendDirect(message);
    });
    return () => {
      stopNotes(); stopRaw(); mine.clear();
      // Whose notes were whose. `unreturned` with a sounding teacher means the piano did not send them back in time to be known.
      const { played, returned, late, slowestMs, unreturned, waiting } = guestReport();
      logger.info('lesson-call.summary', { callId, learnerNotes, teacherNotes: played, returned, late, slowestMs, unreturned: unreturned + waiting,
        ...levels.current });
    };
  }, [callId, guestReport, logger, mine, notes, sendDirect, subscribe, subscribeRaw]);

  useEffect(() => {
    if (!live) return undefined;
    return () => { release(); theirs.clear(); };
  }, [live, release, theirs]);

  const picture = callerMedia.camera && live ? line.remoteStream : null;
  return <section className={`lesson-call ${small ? 'lesson-call--small' : 'lesson-call--full'}`} aria-label={`Lesson with ${name}`}>
    <header>
      <Teacher name={name} person={person} stream={picture} />
      <strong>{name}</strong>
      <span role="status">{live ? (callerMedia.voice ? 'On the line' : 'On the line, microphone off') : line.reconnecting ? 'Reconnecting' : 'Connecting'}</span>
      {speaker === false && <span role="alert">The speaker is not connected, so you cannot hear {name}.</span>}
      {capture.problem && <span role="alert">{capture.problem}</span>}
      <Level label={`${name}’s voice`} value={voice} onChange={setVoice} />
      <button type="button" aria-pressed={!micOn} disabled={Boolean(capture.problem)} onClick={() => setMicOn(!micOn)}>
        {micOn && capture.voice ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
      <button type="button" onClick={() => setSmall(now => !now)}>
        {small ? <IconArrowsMaximize aria-hidden="true" /> : <IconArrowsMinimize aria-hidden="true" />}{small ? 'Larger' : 'Smaller'}</button>
      <button type="button" className="lesson-call__leave" onClick={() => leave()}><IconPhoneOff aria-hidden="true" />Leave</button>
    </header>
    <figure><figcaption><Player player="teacher">{name}</Player></figcaption><Keys player="teacher" board={theirs} label={`${name}'s keyboard`} /></figure>
    {!small && <figure><figcaption><Player player="student">You</Player></figcaption><Keys player="student" board={mine} label="Your keyboard" /></figure>}
  </section>;
}
