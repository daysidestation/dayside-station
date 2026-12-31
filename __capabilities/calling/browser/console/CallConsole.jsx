import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconAppWindow, IconArrowsExchange, IconDeviceTv, IconMaximize, IconMicrophone, IconMicrophoneOff, IconPhoneOff, IconVideo, IconVideoOff, IconX,
} from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { useCallLevels } from '../../../audio-mix/browser/public.js';
import { CallVideo, Level, useLevel } from '../parts.jsx';
import { CallMediaElements } from '../session/CallMediaElements.jsx';
import { CallSession, useCall, useCallReport } from '../session/CallSession.jsx';
import { CallStage } from '../stage/CallStage.jsx';
import { layoutIcons, layoutNames, sizeIcons, sizeNames, useStageControls } from '../stage/useStageControls.js';
import './callConsole.scss';

/** A television can be some time opening its page. */
const CONNECT_WITHIN_MS = 60_000;
const ANSWER_WITHIN_MS = 60_000;
const SETTLE_MS = 600;
const NOTHING_YET = Object.freeze({}), NO_PROVIDERS = new Map();
const endings = {
  left: '', declined: 'Not now, they said. Try again later.', no_answer: 'Nobody answered.', closed: 'They ended the call.',
  lost: 'The connection was lost. Call again to go on.',
  unreachable: 'The screen opened, but this computer could not reach it. Both must be on the home network.',
};

/**
 * The caller's end of a call to a screen in the house.
 *
 * @param {(on: { item, place, open, answered }) => ReactNode} children what the caller may open, such as their lineup.
 *   `open(item)` answers whether the change was sent
 * @param {boolean} [faces] false where nobody there has a camera: the caller's own opens only when they ask for it
 * @param {object} [words] what to say instead of the usual words for a reason the call ended
 * @param {Array} [channels] and {Function} [shapeMicrophone] see useCaller
 */
export default function CallConsole({ place, calls, providers = NO_PROVIDERS, children, onDone, onDenied, faces = true, words = NOTHING_YET, channels, shapeMicrophone }) {
  const logger = useMemo(() => getLogger().child({ component: 'call-console', deviceId: place.id }), [place.id]);
  const count = useRef({ opened: 0, moves: 0 });
  const done = reason => {
    logger.info('call-console.ended', count.current);
    const said = { ...endings, ...words };
    onDone(reason?.error ?? (Object.hasOwn(said, reason) ? said[reason] : words.failed ?? 'The screen could not be opened. Check that it is on, and try again.'));
  };
  return <CallSession end="caller" place={place} calls={calls} connectWithinMs={CONNECT_WITHIN_MS} onDenied={onDenied} onDone={done}
    channels={channels} shapeMicrophone={shapeMicrophone}
    providers={providers} onStageMove={() => { count.current.moves += 1; }}>
    <Room {...{ place, providers, logger, count, faces }}>{children}</Room>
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
  return <Level label={source.id === 'voice' ? source.label : source.label + ' there'} value={moved ?? source.value} disabled={disabled}
    onChange={value => { setMoved(value); onSet(source.id, value); }} />;
}

function Choices({ label, names, icons, value, disabled, onPick }) {
  return <div className="call-console__choices" role="group" aria-label={label}>{Object.entries(names).map(([key, text]) => {
    const Icon = icons[key];
    return <button key={key} type="button" aria-pressed={value === key} disabled={disabled} onClick={() => onPick(key)}><Icon aria-hidden="true" size={22} />{text}</button>;
  })}</div>;
}

const wayIcons = { app: IconAppWindow, shell: IconDeviceTv };
const wayNames = app => ({ app: 'In ' + app[0].toUpperCase() + app.slice(1), shell: 'Full call' });

/** What the other screen shows. It is drawn from what the station and that screen answered, never from the press. */
function TheirScreen({ there, controls, disabled }) {
  const { provider, opening, layout, size, show } = controls;
  const { app, places, canShell, way } = there;
  const inApp = way === 'app';
  // The app takes a call where it has room for the caller. Without room, or in an emergency, there is nothing to choose.
  const either = Boolean(app && canShell && places.compact);
  return <section className="call-console__screen">
    <h4>Their screen</h4>
    {either ? <Choices label="Where the call shows" names={wayNames(app)} icons={wayIcons} value={way} disabled={disabled} onPick={next => show({ way: next })} />
      : app && <p>{inApp ? wayNames(app).app : 'Full call'}</p>}
    {opening && <Choices label="On their screen" names={sizeNames(provider)} icons={sizeIcons} value={size} disabled={disabled} onPick={next => show({ size: next })} />}
    {!inApp && size === 'away' && <Choices label="Faces on their screen" names={layoutNames} icons={layoutIcons} value={layout} disabled={disabled} onPick={next => show({ layout: next })} />}
  </section>;
}

function Room({ place, providers, children, logger, count, faces: seen }) {
  const caller = useCall();
  const { live, camera, microphone, muted, finish, switchCamera } = caller;
  const { report, setLevel } = useCallReport();
  const there = report ?? NOTHING_YET;
  const answered = Boolean(there.answered);
  const talking = live && answered;
  const withCamera = Boolean(camera);
  const autoCamera = useRef(seen && !caller.resumed);
  useEffect(() => {
    if (!answered || !autoCamera.current) return;
    autoCamera.current = false;
    void switchCamera();
  }, [answered, switchCamera]);
  // The name is from before this page moved. It keeps the level people set.
  const [hear, setHear] = useLevel('instruct.visit.hear');
  // What the caller's own page plays, such as their copy of a video.
  const here = useCallLevels(answered);
  useEffect(() => {
    if (!live || answered) return undefined;
    const timer = setTimeout(() => finish('no_answer'), ANSWER_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [finish, live, answered]);

  const controls = useStageControls(providers);
  const { item, place: at, provider, opening, lead, handOver, close } = controls;
  const words = provider?.words;
  const [noRoom, setNoRoom] = useState(false);
  const open = picked => {
    // An app that keeps its place, such as a game under way, may have no room for this. It would play there unseen.
    const fits = there.canShell !== false || there.places?.main || (there.places?.compact && providers.get(picked.provider)?.compact);
    setNoRoom(!fits);
    if (!fits) return false;
    if (!controls.open(picked)) return false;
    count.current.opened += 1;
    logger.info('call-console.opened', { callId: caller.callId, provider: picked.provider, contentId: picked.id });
    return true;
  };
  const voiceThere = there.levels?.find(source => source.id === 'voice')?.value ?? null;
  Object.assign(count.current, { callId: caller.callId, hear, voiceThere, answered });
  const frame = useRef(null);

  const status = caller.reconnecting ? 'Reconnecting' : talking ? 'On the line' : live ? 'Ringing. Someone there must press Answer' : caller.answered ? 'Connecting' : seen ? 'Opening the screen' : 'Calling';
  const faces = (seen || camera) && <div className="call-console__faces">
    {seen && <figure><CallVideo stream={there.camera ? caller.remoteStream : null} label={'Camera in ' + place.name}>
      <IconVideoOff aria-hidden="true" size={32} /></CallVideo>
      <figcaption>{place.name}{talking && !there.camera && (there.cameraFailed ? ' · the camera did not open' : ' · camera off')}{talking && !there.mic && ' · microphone off'}</figcaption></figure>}
    {camera && <figure><CallVideo stream={camera} label="Your camera" mirrored /><figcaption>You</figcaption></figure>}
  </div>;

  return <section className="call-console" aria-label={'Call to ' + place.name}>
    <header>
      <h3>{place.name}</h3>
      <span role="status" data-reconnecting={caller.reconnecting || undefined}>{status}</span>
      <Button variant="secondary" density="compact" aria-pressed={muted} disabled={!caller.canSwitchMicrophone} onClick={caller.switchMicrophone}>
        {microphone && !muted ? <IconMicrophone aria-hidden="true" size={18} /> : <IconMicrophoneOff aria-hidden="true" size={18} />} {muted ? 'Unmute' : 'Mute'}</Button>
      <Button variant="secondary" density="compact" aria-pressed={withCamera} disabled={!answered} onClick={switchCamera}>
        {withCamera ? <IconVideoOff aria-hidden="true" size={18} /> : <IconVideo aria-hidden="true" size={18} />} {withCamera ? 'Stop camera' : 'Show my face'}</Button>
      <Button tone="danger" variant="secondary" density="compact" onClick={() => finish('left')}><IconPhoneOff aria-hidden="true" size={18} /> End</Button>
    </header>
    {caller.problem && <p role="alert">{caller.problem}</p>}
    {noRoom && there.canShell === false && <p role="alert">{wayNames(there.app ?? 'app').app}, that screen has no room for this now.</p>}
    <div className="call-console__room" data-open={opening ? '' : undefined}>
      {(opening || seen) && <div className="call-console__main" ref={frame}>
        {opening ? <>
          <CallStage className="call-console__stage" />
          <div className="call-console__item">
            <strong>{item?.title ?? 'Activity'}</strong>
            {words?.give && words.take && <Button density="compact" variant="secondary" aria-pressed={lead === 'called'} onClick={handOver}>
              <IconArrowsExchange aria-hidden="true" size={18} /> {lead === 'caller' ? words.give : words.take}</Button>}
            <Button density="compact" variant="secondary" aria-label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : frame.current.requestFullscreen()).catch(() => {})}>
              <IconMaximize aria-hidden="true" size={18} /></Button>
            <Button density="compact" variant="secondary" onClick={close}><IconX aria-hidden="true" size={18} /> {words?.close ?? 'Close activity'}</Button>
          </div>
        </> : faces}
      </div>}
      <aside>
        {(opening || !seen) && faces}
        <TheirScreen there={there} controls={controls} disabled={!answered} />
        <section className="call-console__sound">
          <h4>Sound</h4>
          <Level label="Their sound here" value={hear} onChange={setHear} />
          {here.levels.map(({ id, label, value }) => <Level key={id} label={label + ' here'} value={value} onChange={next => here.setLevel(id, next)} />)}
          {(there.levels ?? [NO_VOICE]).map(source => <LevelThere key={source.id} source={source} disabled={!talking} onSet={setLevel} />)}
        </section>
      </aside>
      <div className="call-console__offers">{children?.({ item, place: at, open, answered })}</div>
    </div>
    {answered && <CallMediaElements level={hear} onBlocked={() => logger.warn('call-console.voice-blocked', { callId: caller.callId })} />}
  </section>;
}
