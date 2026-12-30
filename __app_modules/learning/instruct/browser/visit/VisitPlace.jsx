import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { getDeviceId } from '../../../../../frontend/src/lib/deviceIdentity.js';
import { useDeviceConfig } from '../../../../../frontend/src/lib/hooks/useDeviceConfig.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { Face, Level, useCallLine, useLevel, Voice } from '../../../../../__capabilities/calling/browser/public.mjs';
import { useEchoReference, useScreenMedia } from '../../../../../__capabilities/calling/browser/screen-media.mjs';
import { arrange, follow, LAYOUTS, move, nothingOpen, readVisitMessage } from '../../portable/visit.mjs';
import { SharedBook } from './SharedBook.jsx';
import VisitShape from './VisitShape.jsx';
import './visitPlace.scss';

const JOIN_RETRY_MS = 1_500;
/** Nobody is calling this screen any more. */
const GIVE_UP_MS = 45_000;
const BAR_MS = 5_000;
const ANSWERED = 'visit.answered'; // survives a reload of this page, which then goes on without asking again
const layouts = { faces: 'Faces', beside: 'Book and faces', full: 'Book only' };

/** The screen's end of a visit. It rings with the camera and microphone off until someone here answers. */
export default function VisitPlace({ device, clear }) {
  if (!device) return <div className="visit-screen"><p role="status">A visit opens on a household screen.</p></div>;
  // On a device with two screens `device` is the device, and this page joins as itself.
  const own = /^fleet:(.+)$/.exec(getDeviceId())?.[1] ?? device;
  return <JoinedVisit key={device} deviceId={own} settingsOf={device} clear={clear} />;
}

function JoinedVisit({ deviceId, settingsOf, clear }) {
  const logger = useMemo(() => getLogger().child({ component: 'visit-screen', deviceId }), [deviceId]);
  const [session, setSession] = useState(null);
  const [answered, setAnswered] = useState(false);
  const [shared, setShared] = useState(nothingOpen);
  const [theirCamera, setTheirCamera] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [voice, setVoice] = useLevel('visit.voice');
  const [media, setMedia] = useState({ stream: null, problem: null });
  const [awake, setAwake] = useState(true);
  const bar = useRef(null);
  const over = useRef(false);
  const latest = useRef({}); latest.current.clear = clear;

  const done = useCallback(reason => {
    if (over.current) return;
    over.current = true;
    logger.info('visit-screen.ended', { callId: latest.current.callId ?? null, reason });
    latest.current.clear?.();
  }, [logger]);
  const leave = useCallback(reason => { if (!over.current) latest.current.hangUp?.(reason); done(reason); }, [done]);
  // First, so that the other end is told before the line is taken down.
  useEffect(() => () => { if (latest.current.callId && !over.current) { over.current = true; latest.current.hangUp?.('closed'); } }, []);

  useEffect(() => {
    let gone = false, timer = null;
    const until = Date.now() + GIVE_UP_MS;
    const join = async () => {
      try {
        const lease = await DaysideAPI(`api/v1/homeline/devices/${encodeURIComponent(deviceId)}/join-active`, { kind: 'visit' }, 'POST');
        if (gone) return;
        if (lease?.callId) {
          logger.info('visit-screen.joined', { callId: lease.callId });
          setAnswered(lease.detail?.answer === 'drop-in' || sessionStorage.getItem(ANSWERED) === lease.callId);
          setSession({ ...lease, peerId: lease.tvPeerId, credential: lease.tvCredential, peerRevision: 0 });
          return;
        }
      } catch (error) {
        if (gone) return;
        logger.warn('visit-screen.join-failed', { reason: error.message });
      }
      if (Date.now() > until) done('nobody'); else timer = setTimeout(join, JOIN_RETRY_MS);
    };
    void join();
    return () => { gone = true; clearTimeout(timer); };
  }, [deviceId, done, logger]);

  const audio = answered && micOn ? media.stream?.getAudioTracks()[0] ?? null : null;
  const video = answered ? media.stream?.getVideoTracks()[0] ?? null : null;
  const line = useCallLine({ role: 'tv', session, audio, video, onEnd: done,
    onMessage: useCallback(raw => {
      const heard = readVisitMessage(raw);
      if (heard?.type === 'shared') { setShared(mine => follow(mine, heard.shared)); setTheirCamera(heard.camera); }
      if (heard?.type === 'set') setVoice(heard.voice);
    }, [setVoice]) });
  const { live, sendMessage, hangUp } = line;
  latest.current.hangUp = hangUp; latest.current.callId = session?.callId ?? null;
  const withCamera = Boolean(video), withMic = Boolean(audio);
  useEffect(() => { if (live) sendMessage({ type: 'here', answered, camera: withCamera, mic: withMic, voice }); }, [answered, live, sendMessage, voice, withCamera, withMic]);

  const { activity, at, lead, layout } = shared;
  const leading = Boolean(activity) && lead === 'learner';
  const answer = () => {
    logger.info('visit-screen.answered', { callId: session.callId });
    try { sessionStorage.setItem(ANSWERED, session.callId); } catch { /* storage unavailable */ }
    setAnswered(true);
  };
  const turn = page => { setShared(now => move(now, 'learner', activity.key, { page })); sendMessage({ type: 'ask', key: activity.key, at: { page } }); };
  const show = next => { setShared(now => arrange(now, next)); sendMessage({ type: 'ask', layout: next }); };

  // With the book alone on the screen the buttons go away until someone presses something.
  const wake = useCallback(() => setAwake(value => (value ? value : true)), []);
  const hides = answered && layout === 'full';
  useEffect(() => {
    window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake);
    return () => { window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake); };
  }, [wake]);
  useEffect(() => {
    if (!hides || !awake) return undefined;
    const timer = setTimeout(() => setAwake(false), BAR_MS);
    return () => clearTimeout(timer);
  }, [awake, hides]);
  // A television remote has arrows and one button. Whoever leads turns pages with left and right; up and down reach the buttons.
  useEffect(() => {
    const onKey = event => {
      const buttons = [...bar.current?.querySelectorAll('button:not(:disabled)') ?? []];
      if (!buttons.length) return;
      const now = buttons.indexOf(document.activeElement);
      const go = index => { event.preventDefault(); event.stopImmediatePropagation(); buttons[(index + buttons.length) % buttons.length].focus(); };
      if (event.key === 'Escape') {
        // The first press shows the way out, the second takes it.
        if (now === buttons.length - 1) { event.preventDefault(); event.stopImmediatePropagation(); buttons[now].click(); } else go(-1);
      } else if (event.key === 'ArrowDown') go(now + 1);
      else if (event.key === 'ArrowUp') go(now < 0 ? -1 : now - 1);
      else if (!leading && event.key === 'ArrowRight' && document.activeElement?.type !== 'range') go(now + 1);
      else if (!leading && event.key === 'ArrowLeft' && document.activeElement?.type !== 'range') go(now < 0 ? -1 : now - 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [leading]);

  useChime(Boolean(session) && live && !answered);
  const name = session?.detail?.name ?? 'Your teacher';
  if (!session) return <VisitShape />;
  if (!answered) return <div className="visit-screen visit-screen--ring" role="alertdialog" aria-label={name + ' is calling'} ref={bar}>
    <h1>{name}</h1><p>is calling</p>
    <div>
      <button type="button" className="visit-screen__answer" autoFocus onClick={answer}><IconPhone aria-hidden="true" />Answer</button>
      <button type="button" onClick={() => leave('declined')}><IconPhoneOff aria-hidden="true" />Not now</button>
    </div>
    <small>The camera and microphone turn on when you answer.</small>
  </div>;
  return <div className="visit-screen" data-layout={activity ? layout : 'faces'} data-awake={!hides || awake || undefined}>
    <ScreenMedia settingsOf={settingsOf} remoteStream={line.remoteStream} onMedia={setMedia} logger={logger} />
    {activity && layout !== 'faces' && <SharedBook activity={activity} page={at.page} leading={leading} onTurn={turn} />}
    <div className="visit-screen__faces">
      <figure><Face stream={theirCamera ? line.remoteStream : null} label={name} /><figcaption>{name}</figcaption></figure>
      <figure><Face stream={media.stream} label="Your camera" mirrored /><figcaption>You</figcaption></figure>
    </div>
    <footer ref={bar}>
      <strong>{name}</strong>
      <span role="status">{line.reconnecting ? 'Reconnecting' : !live ? 'Connecting' : leading ? 'You turn the pages' : ''}</span>
      {media.problem && <span role="alert">{media.problem}</span>}
      <Level label={`${name}’s voice`} value={voice} onChange={setVoice} />
      {activity && LAYOUTS.map(key => <button key={key} type="button" aria-pressed={layout === key} onClick={() => show(key)}>{layouts[key]}</button>)}
      <button type="button" aria-pressed={!micOn} onClick={() => setMicOn(now => !now)}>{withMic ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
      <button type="button" className="visit-screen__leave" onClick={() => leave('closed')}><IconPhoneOff aria-hidden="true" />Leave</button>
    </footer>
    <Voice stream={line.remoteStream} level={voice} onBlocked={() => logger.warn('visit-screen.voice-blocked', { callId: session.callId })} />
  </div>;
}

/** The screen's camera and microphone, opened only once someone has answered. */
function ScreenMedia({ settingsOf, remoteStream, onMedia, logger }) {
  const { devices, loading, hasResult } = useDeviceConfig({ retryTransient: false, clearDataOnError: true });
  const { videoRef, mergedStream, bridge, bridgeActive, cameraError } = useScreenMedia(loading && !hasResult ? undefined : devices[settingsOf]?.input || null);
  useEchoReference({ remoteStream, bridge, active: bridgeActive, logger });
  const failed = Boolean(cameraError);
  useEffect(() => {
    if (failed) logger.warn('visit-screen.media-failed', {});
    onMedia({ stream: mergedStream, problem: failed ? 'The camera did not open, so they cannot see you.' : null });
  }, [failed, logger, mergedStream, onMedia]);
  return <video ref={videoRef} hidden muted playsInline />;
}

/** Two soft notes every few seconds while it rings. */
function useChime(ringing) {
  useEffect(() => {
    if (!ringing || typeof AudioContext === 'undefined') return undefined;
    const context = new AudioContext();
    const chime = () => [660, 880].forEach((frequency, i) => {
      const at = context.currentTime + i * 0.35, tone = context.createOscillator(), level = context.createGain();
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0, at); level.gain.linearRampToValueAtTime(0.2, at + 0.03); level.gain.exponentialRampToValueAtTime(0.001, at + 0.9);
      tone.connect(level).connect(context.destination); tone.start(at); tone.stop(at + 1);
    });
    chime();
    const timer = setInterval(chime, 3_000);
    return () => { clearInterval(timer); context.close().catch(() => {}); };
  }, [ringing]);
}
