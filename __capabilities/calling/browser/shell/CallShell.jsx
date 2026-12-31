import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowsMaximize, IconArrowsMinimize, IconCameraOff, IconLayoutColumns, IconLayoutSidebarRight, IconMicrophone, IconMicrophoneOff,
  IconPhone, IconPhoneOff, IconPictureInPicture, IconRectangle, IconUsers,
} from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { useCallLevels } from '../../../audio-mix/browser/public.js';
import { CallVideo, useLevel } from '../parts.jsx';
import { CallMediaElements } from '../session/CallMediaElements.jsx';
import { CallSession, useCall, useCallReport } from '../session/CallSession.jsx';
import { useSpeaking } from '../session/useSpeaking.js';
import { CallStage } from '../stage/CallStage.jsx';
import { layoutNames, sizeNames, useStageControls } from '../stage/useStageControls.js';
import CallShellShape from './CallShellShape.jsx';
import { ScreenMedia } from './ScreenMedia.jsx';
import { useChime } from './useChime.js';
import { useRemoteKeys } from './useRemoteKeys.js';
import './callShell.scss';

const BAR_MS = 5_000;
const layoutIcons = { 'side-by-side': IconLayoutColumns, focus: IconPictureInPicture };
const sizeIcons = { away: IconUsers, beside: IconLayoutSidebarRight, full: IconRectangle };

/** A call that has the screen to itself. It rings with the camera and microphone off until someone here answers. */
export default function CallShell({ providers, device, clear }) {
  if (!device) return <div className="call-shell call-shell--plain"><p role="status">A call opens on a household screen.</p></div>;
  // On a device with two screens `device` is the device, and this page joins as itself.
  const own = /^fleet:(.+)$/.exec(getDeviceId())?.[1] ?? device;
  return <JoinedCall key={device} providers={providers} deviceId={own} settingsOf={device} clear={clear} />;
}

/** A call on this screen. `lease` is given when a page that stays open underneath has joined already. */
export function JoinedCall({ providers, deviceId, settingsOf, clear, lease }) {
  const logger = useMemo(() => getLogger().child({ component: 'call-shell', deviceId }), [deviceId]);
  return <CallSession providers={providers} deviceId={deviceId} kind={lease ? 'page-visit' : 'visit'} lease={lease} onDone={reason => {
    logger.info('call-shell.ended', { reason });
    clear?.();
  }}>
    <Room providers={providers} settingsOf={settingsOf} overPage={Boolean(lease)} logger={logger} />
  </CallSession>;
}

function Room({ providers, settingsOf, overPage, logger }) {
  const call = useCall();
  const { session, answered, live, put, callerMedia } = call;
  const { sendReport, listenLevel } = useCallReport();
  const [micOn, setMicOn] = useState(true);
  const [voice, setVoice] = useLevel('visit.voice');
  const [media, setMedia] = useState({ stream: null, problem: null });
  const { levels: sources, setLevel: setSource } = useCallLevels(answered);
  const mic = answered && micOn ? media.stream?.getAudioTracks()[0] ?? null : null;
  const camera = answered ? media.stream?.getVideoTracks()[0] ?? null : null;
  useEffect(() => { put('voice', mic); }, [mic, put]);
  useEffect(() => { put('camera', camera); }, [camera, put]);
  useEffect(() => listenLevel((id, value) => {
    if (id === 'voice') setVoice(value);
    else setSource(id, value);
  }), [listenLevel, setSource, setVoice]);
  const withCamera = Boolean(camera), withMic = Boolean(mic), cameraFailed = answered && !camera && Boolean(media.problem);
  const theirVoice = callerMedia.voice;
  useEffect(() => {
    if (!session) return;
    sendReport({
      app: null, way: 'shell', places: { main: true, compact: false }, canShell: true,
      answered, camera: withCamera, mic: withMic, cameraFailed, voice: theirVoice,
      levels: [{ id: 'voice', label: 'Your voice there', value: voice }, ...sources],
    });
  }, [answered, cameraFailed, sendReport, session, sources, theirVoice, voice, withCamera, withMic]);

  useChime(Boolean(session) && live && !answered);
  if (!session) return <CallShellShape />;
  const name = session.detail?.name ?? 'Someone', person = session.detail?.person;
  const portrait = person && <span className="call-shell__portrait" aria-hidden="true"><ProfileAvatar id={person} name={name} size={512} /></span>;
  if (!answered) return <Ring name={name} portrait={portrait} overPage={overPage} call={call} />;
  return <>
    <OnTheLine {...{ providers, overPage, call, name, portrait, media, withMic, micOn, setMicOn }} />
    {/* Outside the view, so that no layout can stop the voice. */}
    <CallMediaElements level={voice} onBlocked={() => logger.warn('call-shell.voice-blocked', { callId: session.callId })}>
      <ScreenMedia settingsOf={settingsOf} remoteStream={call.remoteStream} onMedia={setMedia} logger={logger} />
    </CallMediaElements>
  </>;
}

function Ring({ name, portrait, overPage, call }) {
  const root = useRef(null);
  useRemoteKeys(root, { on: true, stageArrows: false, stage: null });
  return <div className="call-shell call-shell--ring" data-over={overPage ? '' : undefined} role="alertdialog" aria-label={name + ' is calling'} ref={root}>
    {portrait}<h1>{name}</h1><p>is calling</p>
    <div>
      <button type="button" className="call-shell__answer" autoFocus onClick={call.answer}><IconPhone aria-hidden="true" />Answer</button>
      <button type="button" onClick={call.refuse}><IconPhoneOff aria-hidden="true" />Not now</button>
    </div>
    <small>The camera and microphone turn on when you answer.</small>
  </div>;
}

function Choices({ label, names, icons, value, onPick }) {
  return <span className="call-shell__choices" role="group" aria-label={label}>{Object.entries(names).map(([key, text]) => {
    const Icon = icons[key];
    return <button key={key} type="button" aria-pressed={value === key} onClick={() => onPick(key)}><Icon aria-hidden="true" />{text}</button>;
  })}</span>;
}

/** Only this reads the voice, which changes several times a second. */
function TheirFace({ name, stream, portrait }) {
  const speaking = useSpeaking();
  return <figure className="call-shell__them" data-speaking={speaking || undefined}>
    <CallVideo stream={stream} label={name}>{portrait}</CallVideo><figcaption>{name}</figcaption>
  </figure>;
}

function OnTheLine({ providers, overPage, call, name, portrait, media, withMic, micOn, setMicOn }) {
  const { place, provider, opening, lead, layout, size, show } = useStageControls(providers);
  const [small, setSmall] = useState(false);
  const [awake, setAwake] = useState(true);
  const root = useRef(null);
  const view = size === 'away' ? layout : size;
  const leading = place != null && lead === 'called' && size !== 'away' && !small;
  // With the stage alone on the screen the buttons go away until someone presses something. This hears a key before the
  // remote's keys take it, so the button they reach can be seen.
  const wake = useCallback(() => setAwake(true), []);
  const hides = size === 'full';
  useEffect(() => {
    window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake, true);
    return () => { window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake, true); };
  }, [wake]);
  useEffect(() => {
    if (!hides || !awake) return undefined;
    const timer = setTimeout(() => setAwake(false), BAR_MS);
    return () => clearTimeout(timer);
  }, [awake, hides]);

  useRemoteKeys(root, { on: !small, stageArrows: leading && Boolean(provider?.ownsArrows), stage: '.call-shell__stage' });

  const line = call.reconnecting ? 'Reconnecting' : call.live ? '' : 'Connecting';
  return <div className="call-shell" data-over={overPage ? '' : undefined} ref={root} data-small={small || undefined} data-view={view} data-awake={!hides || awake || undefined}>
    <CallStage className="call-shell__stage" active={size !== 'away' && !small} />
    <div className="call-shell__faces">
      <TheirFace name={name} stream={call.callerMedia.camera ? call.remoteStream : null} portrait={portrait} />
      <figure className="call-shell__you"><CallVideo stream={media.stream} label="Your camera" mirrored>
        <IconCameraOff className="call-shell__no-camera" aria-hidden="true" /></CallVideo><figcaption>You</figcaption></figure>
    </div>
    <p className="call-shell__line" role="status">{line}</p>
    <footer>
      <span className="call-shell__say">{media.problem ? <span role="alert">{media.problem}</span> : leading ? provider.words.leading : ''}</span>
      {opening && <Choices label="On this screen" names={sizeNames(provider)} icons={sizeIcons} value={size} onPick={next => show({ size: next })} />}
      {size === 'away' && <Choices label="Faces" names={layoutNames} icons={layoutIcons} value={layout} onPick={next => show({ layout: next })} />}
      {overPage && <button type="button" onClick={() => setSmall(now => !now)}>{small ? <IconArrowsMaximize aria-hidden="true" /> : <IconArrowsMinimize aria-hidden="true" />}{small ? 'Larger' : 'Smaller'}</button>}
      <button type="button" className="call-shell__mute" aria-pressed={!micOn} onClick={() => setMicOn(now => !now)}>{withMic ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
      <button type="button" className="call-shell__leave" onClick={() => call.leave()}><IconPhoneOff aria-hidden="true" />Leave</button>
    </footer>
  </div>;
}
