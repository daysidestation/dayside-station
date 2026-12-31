import { useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowsExchange, IconMaximize, IconMicrophone, IconMicrophoneOff, IconPhoneOff, IconVideo, IconVideoOff, IconX } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { CallVideo, Level, Lineup, useLevel } from '../../../../../__capabilities/calling/browser/public.mjs';
import { CallMediaElements, CallSession, CallStage, useCall, useCallReport } from '../../../../../__capabilities/calling/browser/session.mjs';
import { layoutNames, useVisitStage } from './useVisitStage.js';
import './visit.scss';

/** A television can be some time opening its page. */
const CONNECT_WITHIN_MS = 60_000;
const ANSWER_WITHIN_MS = 60_000;
const SETTLE_MS = 600;
const endings = {
  left: '', declined: 'Not now, they said. Try again later.', no_answer: 'Nobody answered.', closed: 'They ended the visit.',
  lost: 'The connection was lost. Call again to go on.',
  unreachable: 'The screen opened, but this computer could not reach it. Both must be on the home network.',
};

/** The instructor's end of a visit to a screen in the house. It holds the shared copy of what is open there. */
export function Visit({ place, calls, activities, lineup, onDone, onDenied }) {
  const logger = useMemo(() => getLogger().child({ component: 'visit', deviceId: place.id }), [place.id]);
  const count = useRef({ opened: 0, moves: 0 });
  const done = reason => {
    logger.info('visit.ended', count.current);
    onDone(reason?.error ?? (Object.hasOwn(endings, reason) ? endings[reason] : 'The screen could not be opened. Check that it is on, and try again.'));
  };
  return <CallSession end="caller" place={place} calls={calls} connectWithinMs={CONNECT_WITHIN_MS} onDenied={onDenied} onDone={done}
    providers={activities} onStageMove={() => { count.current.moves += 1; }}>
    <VisitRoom place={place} activities={activities} lineup={lineup} logger={logger} count={count} />
  </CallSession>;
}

const NO_VOICE = { id: 'voice', label: 'Your voice there', value: 100 };

/** A loudness at the other end. It follows the finger, and then shows what that screen answered. */
function LevelThere({ source, disabled, onSet }) {
  const [moved, setMoved] = useState(null);
  useEffect(() => {
    if (moved === null) return undefined;
    const timer = setTimeout(() => setMoved(null), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [moved]);
  return <Level label={source.label} value={moved ?? source.value} disabled={disabled}
    onChange={value => { setMoved(value); onSet(source.id, value); }} />;
}

function VisitRoom({ place, activities, lineup, logger, count }) {
  const caller = useCall();
  const { live, camera, microphone, muted, finish, switchCamera } = caller;
  const { report, setLevel } = useCallReport();
  const there = report ?? {};
  const talking = live && there.answered;
  const withCamera = Boolean(camera);
  const autoCamera = useRef(!caller.resumed);
  useEffect(() => {
    if (!there.answered || !autoCamera.current) return;
    autoCamera.current = false;
    void switchCamera();
  }, [there.answered, switchCamera]);
  const [hear, setHear] = useLevel('instruct.visit.hear');
  const stage = useRef(null);
  useEffect(() => {
    if (!live || there.answered) return undefined;
    const timer = setTimeout(() => finish('no_answer'), ANSWER_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [finish, live, there.answered]);

  const { activity, at, opening, lead, layout, show, handOver, close, open: start } = useVisitStage(activities);
  const open = item => {
    if (!start(item)) return false;
    count.current.opened += 1;
    logger.info('visit.activity-opened', { callId: caller.callId, kind: item.provider, contentId: item.id });
    return true;
  };
  const offered = activity && activities.get(activity.provider), words = offered?.words;
  const voiceThere = there.levels?.find(source => source.id === 'voice')?.value ?? null;
  Object.assign(count.current, { callId: caller.callId, hear, voiceThere, answered: Boolean(there.answered) });

  return <section className="visit" aria-label={'Visit to ' + place.name}>
    <header>
      <h3>{place.name}</h3>
      <span role="status">{caller.reconnecting ? 'Reconnecting' : talking ? 'On the line' : live ? 'Ringing. Someone there must press Answer' : caller.answered ? 'Connecting' : 'Opening the screen'}</span>
      <Level label="Their sound here" value={hear} onChange={setHear} />
      {(there.levels ?? [NO_VOICE]).map(source => <LevelThere key={source.id} source={source} disabled={!talking} onSet={setLevel} />)}
      <Button variant="secondary" density="compact" aria-pressed={muted} disabled={!caller.canSwitchMicrophone} onClick={caller.switchMicrophone}>
        {microphone && !muted ? <IconMicrophone aria-hidden="true" size={18} /> : <IconMicrophoneOff aria-hidden="true" size={18} />} {muted ? 'Unmute' : 'Mute'}</Button>
      <Button variant="secondary" density="compact" aria-pressed={withCamera} disabled={!there.answered} onClick={switchCamera}>
        {withCamera ? <IconVideoOff aria-hidden="true" size={18} /> : <IconVideo aria-hidden="true" size={18} />} {withCamera ? 'Stop camera' : 'Show my face'}</Button>
      <Button tone="danger" variant="secondary" density="compact" onClick={() => finish('left')}><IconPhoneOff aria-hidden="true" size={18} /> End</Button>
    </header>
    {caller.problem && <p role="alert">{caller.problem}</p>}
    <div className="visit__room" data-open={opening ? '' : undefined}>
      {opening && <div className="visit__stage" ref={stage}>
        <CallStage className="visit-stage" />
        <div className="visit__controls">
          <strong>{activity?.title ?? 'Activity'}</strong>
          <span role="group" aria-label="On their screen"><small>Their screen</small>{Object.entries(layoutNames(offered)).map(([key, label]) =>
            <Button key={key} density="compact" variant="secondary" aria-pressed={layout === key} onClick={() => show(key)}>{label}</Button>)}</span>
          {words?.give && words.take && <Button density="compact" variant="secondary" aria-pressed={lead === 'called'} onClick={handOver}>
            <IconArrowsExchange aria-hidden="true" size={18} /> {lead === 'caller' ? words.give : words.take}</Button>}
          <Button density="compact" variant="secondary" aria-label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : stage.current.requestFullscreen()).catch(() => {})}>
            <IconMaximize aria-hidden="true" size={18} /></Button>
          <Button density="compact" variant="secondary" onClick={close}><IconX aria-hidden="true" size={18} /> {words?.close ?? 'Close activity'}</Button>
        </div>
      </div>}
      <div className="visit__faces">
        <figure><CallVideo stream={there.camera ? caller.remoteStream : null} label={'Camera in ' + place.name} />
          <figcaption>{place.name}{talking && !there.camera && (there.cameraFailed ? ' · the camera did not open' : ' · camera off')}{talking && !there.mic && ' · microphone off'}</figcaption></figure>
        {camera && <figure><CallVideo stream={camera} label="Your camera" mirrored /><figcaption>You</figcaption></figure>}
      </div>
      <Lineup providers={activities} lineup={lineup} item={activity} place={at} onOpen={open} answered={Boolean(there.answered)} />
    </div>
    {there.answered && <CallMediaElements level={hear} onBlocked={() => logger.warn('visit.voice-blocked', { callId: caller.callId })} />}
  </section>;
}
