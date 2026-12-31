import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconCameraOff, IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff,
} from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { useCallLevels, useDuckWhile } from '../../../audio-mix/browser/public.js';
import { CallVideo, useLevel } from '../parts.jsx';
import { CallMediaElements } from '../session/CallMediaElements.jsx';
import { CallSession, useCall, useCallReport } from '../session/CallSession.jsx';
import { useSpeaking } from '../session/useSpeaking.js';
import { LendCall, useHostOffer, wayOf } from '../host/CallHost.jsx';
import { CallStage, useCallStage } from '../stage/CallStage.jsx';
import { layoutIcons, layoutNames, sizeIcons, sizeNames, useStageControls } from '../stage/useStageControls.js';
import CallShellShape from './CallShellShape.jsx';
import { ScreenMedia } from './ScreenMedia.jsx';
import { useChime } from './useChime.js';
import { useRemoteKeys } from './useRemoteKeys.js';
import './callShell.scss';

const BAR_MS = 5_000, PAUSE_MS = 1_500, TOLD_MS = 10_000;
const ON_ITS_OWN = Object.freeze({ main: true, compact: false });

/** A call that has the screen to itself. It rings with the camera and microphone off until someone here answers. */
export default function CallShell({ providers, device, clear }) {
  if (!device) return <div className="call-shell call-shell--plain"><p role="status">A call opens on a household screen.</p></div>;
  // On a device with two screens `device` is the device, and this page joins as itself.
  const own = /^fleet:(.+)$/.exec(getDeviceId())?.[1] ?? device;
  return <JoinedCall key={device} providers={providers} deviceId={own} settingsOf={device} clear={clear} />;
}

const MUTED = 'visit.muted';
function wasMuted(callId) { try { return sessionStorage.getItem(MUTED) === callId; } catch { return false; } }
const ENDED_MS = 4_000;
const endings = { nobody: 'Nobody is calling now.', lost: 'The connection was lost.' };

/** A call on this screen. `lease` is given when a page that stays open underneath has joined already. */
export function JoinedCall({ providers, deviceId, settingsOf, clear, lease }) {
  const logger = useMemo(() => getLogger().child({ component: 'call-shell', deviceId }), [deviceId]);
  const [ended, setEnded] = useState(null);
  useEffect(() => {
    if (!ended) return undefined;
    const timer = setTimeout(() => clear?.(), ENDED_MS);
    return () => clearTimeout(timer);
  }, [clear, ended]);
  if (ended) return <div className="call-shell call-shell--plain" data-over={lease ? '' : undefined} data-ended=""><p role="status">{ended}</p></div>;
  return <CallSession providers={providers} deviceId={deviceId} kind={lease ? 'page-visit' : 'visit'} lease={lease} onDone={reason => {
    logger.info('call-shell.ended', { reason });
    // Whoever left here knows why. Otherwise say so before the screen goes back.
    if (reason === 'closed' || reason === 'declined') clear?.();
    else setEnded(endings[reason] ?? 'The call ended.');
  }}>
    <Room providers={providers} settingsOf={settingsOf} overPage={Boolean(lease)} logger={logger} />
  </CallSession>;
}

function Room({ providers, settingsOf, overPage, logger }) {
  const call = useCall();
  const { session, answered, live, put, callerMedia } = call;
  const { sendReport, listenLevel } = useCallReport();
  const callId = session?.callId;
  const [muted, setMuted] = useState(null); // null until someone here chooses, since a reload may have been muted
  const micOn = !(muted ?? (callId ? wasMuted(callId) : false));
  const setMicOn = useCallback(on => {
    setMuted(!on);
    try { if (on) sessionStorage.removeItem(MUTED); else sessionStorage.setItem(MUTED, callId); } catch { /* storage unavailable */ }
  }, [callId]);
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
  const offer = useHostOffer();
  const { stage } = useCallStage();
  const compactItem = Boolean(stage.item && providers.get(stage.item.provider)?.compact);
  const way = wayOf(offer, stage, compactItem);
  const { app = null, places = ON_ITS_OWN, canShell = true } = offer ?? {};
  useEffect(() => {
    if (!session) return;
    sendReport({
      app, way, places, canShell,
      answered, camera: withCamera, mic: withMic, cameraFailed, voice: theirVoice,
      levels: [{ id: 'voice', label: 'Your voice there', value: voice }, ...sources],
    });
  }, [answered, app, cameraFailed, canShell, places, way, sendReport, session, sources, theirVoice, voice, withCamera, withMic]);

  useChime(Boolean(session) && live && !answered);
  const name = session?.detail?.name ?? 'Someone', person = session?.detail?.person;
  const inApp = way === 'app';
  const lent = useMemo(() => (inApp ? { answered, name, person, compactItem, camera: media.stream, problem: media.problem, micOn, setMicOn } : null), [answered, compactItem, inApp, media, micOn, name, person, setMicOn]);
  if (!session) return overPage ? null : <CallShellShape />;
  const portrait = person && <span className="call-shell__portrait" aria-hidden="true"><ProfileAvatar id={person} name={name} size={512} /></span>;
  return <>
    {!inApp && !answered && <Ring name={name} portrait={portrait} overPage={overPage} call={call} />}
    {!inApp && answered && <OnTheLine {...{ providers, overPage, call, name, portrait, media, withMic, micOn, setMicOn }} />}
    {overPage && <LendCall value={lent} />}
    {answered && <DipWhileTheySpeak />}
    {/* Outside the view, so that no layout can stop the voice. */}
    <CallMediaElements level={voice} onBlocked={() => logger.warn('call-shell.voice-blocked', { callId: session.callId })}>
      <ScreenMedia settingsOf={settingsOf} remoteStream={call.remoteStream} onMedia={setMedia} logger={logger} />
    </CallMediaElements>
  </>;
}

function Ring({ name, portrait, overPage, call }) {
  const root = useRef(null);
  const answer = useRef(null);
  // Over a page that someone is using, the next press is meant for that page. Wait until they pause, and never take the
  // keys from somebody who is typing.
  const [ready, setReady] = useState(!overPage);
  useEffect(() => {
    if (ready) { answer.current.focus(); return undefined; }
    let timer;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => (document.activeElement?.matches('input, textarea, select, [contenteditable]') ? wait() : setReady(true)), PAUSE_MS);
    };
    wait();
    window.addEventListener('keydown', wait, true);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', wait, true); };
  }, [ready]);
  useRemoteKeys(root, { on: ready, stageArrows: false, stage: null });
  return <div className="call-shell call-shell--ring" data-over={overPage ? '' : undefined} role="alertdialog" aria-label={name + ' is calling'} ref={root}>
    {portrait}<h1>{name}</h1><p>is calling</p>
    <div>
      <button type="button" className="call-shell__answer" ref={answer} onClick={call.answer}><IconPhone aria-hidden="true" />Answer</button>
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

/** What plays here makes room for the caller's voice. */
function DipWhileTheySpeak() {
  useDuckWhile(useSpeaking());
  return null;
}

/** Only this and the dip read the voice, which changes several times a second. */
function TheirFace({ name, stream, portrait }) {
  const speaking = useSpeaking();
  return <figure className="call-shell__them" data-speaking={speaking || undefined}>
    <CallVideo stream={stream} label={name}>{portrait}</CallVideo><figcaption>{name}</figcaption>
  </figure>;
}

function OnTheLine({ providers, overPage, call, name, portrait, media, withMic, micOn, setMicOn }) {
  const { place, provider, opening, lead, layout, size, show } = useStageControls(providers);
  const [awake, setAwake] = useState(true);
  const root = useRef(null);
  const view = size === 'away' ? layout : size;
  const leading = place != null && lead === 'called' && size !== 'away';
  // With the stage alone on the screen the buttons go away until someone wants them. Turning a page is not that.
  const [touched, setTouched] = useState(0);
  const wake = useCallback(() => { setAwake(true); setTouched(now => now + 1); }, []);
  const hides = size === 'full', stageArrows = leading && Boolean(provider?.ownsArrows);
  useEffect(() => {
    if (!hides || !awake) return undefined;
    const timer = setTimeout(() => setAwake(false), BAR_MS);
    return () => clearTimeout(timer);
  }, [awake, hides, touched]);
  const onPointerDown = event => {
    const middle = Math.abs(event.clientX / window.innerWidth - 0.5) < 0.17;
    if (!stageArrows || middle || !event.target.closest('.call-shell__stage')) wake();
  };
  // The answer button is gone. Without a place for the keys, they would go to the page underneath.
  useEffect(() => { root.current.focus({ preventScroll: true }); }, []);
  useRemoteKeys(root, { on: true, stageArrows, stage: '.call-shell__stage', asleep: hides && !awake, onWake: wake });

  const { problem } = media;
  const [told, setTold] = useState(null);
  useEffect(() => {
    if (!problem) return undefined;
    const timer = setTimeout(() => setTold(problem), TOLD_MS);
    return () => clearTimeout(timer);
  }, [problem]);
  const line = call.reconnecting ? 'Reconnecting' : !call.live ? 'Connecting' : problem !== told ? problem : '';
  return <div className="call-shell" data-over={overPage ? '' : undefined} ref={root} role="dialog" aria-label={'Call with ' + name} tabIndex={-1} onPointerDown={onPointerDown}
    data-view={view} data-awake={!hides || awake || undefined}>
    <CallStage className="call-shell__stage" active={size !== 'away'} />
    <div className="call-shell__faces">
      <TheirFace name={name} stream={call.callerMedia.camera ? call.remoteStream : null} portrait={portrait} />
      <figure className="call-shell__you"><CallVideo stream={media.stream} label="Your camera" mirrored>
        <IconCameraOff className="call-shell__no-camera" aria-hidden="true" /></CallVideo><figcaption>You</figcaption></figure>
    </div>
    <p className="call-shell__line" role="status">{line}</p>
    <footer>
      <span className="call-shell__say">{problem ? <span role="alert">{problem}</span> : leading ? provider.words.leading : ''}</span>
      {opening && <Choices label="On this screen" names={sizeNames(provider)} icons={sizeIcons} value={size} onPick={next => show({ size: next })} />}
      {size === 'away' && <Choices label="Faces" names={layoutNames} icons={layoutIcons} value={layout} onPick={next => show({ layout: next })} />}
      <button type="button" className="call-shell__mute" aria-pressed={!micOn} onClick={() => setMicOn(!micOn)}>{withMic ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
      <button type="button" className="call-shell__leave" onClick={() => call.leave()}><IconPhoneOff aria-hidden="true" />Leave</button>
    </footer>
  </div>;
}
