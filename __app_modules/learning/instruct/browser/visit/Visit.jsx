import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowsExchange, IconMaximize, IconMicrophone, IconMicrophoneOff, IconPhoneOff, IconVideo, IconVideoOff, IconX } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { Face, Level, useCaller, useLevel, Voice } from '../../../../../__capabilities/calling/browser/public.mjs';
import { arrange, closeActivity, handOver, nothingOpen, visitRules } from '../../portable/visit.mjs';
import { Lineup } from './Lineup.jsx';
import { layoutNames, Material } from './Material.jsx';
import './visit.scss';

const CHANNELS = [{ kind: 'audio', direction: 'sendrecv' }, { kind: 'video', direction: 'sendrecv' }];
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
  const { move, openActivity, readVisitMessage } = useMemo(() => visitRules(activities), [activities]);
  const [shared, setShared] = useState(nothingOpen);
  const [there, setThere] = useState({ answered: false, camera: false, mic: false, voice: null });
  const [moved, setMoved] = useState(null); // how loud the instructor just asked to be there; the screen keeps the level
  const [hear, setHear] = useLevel('instruct.visit.hear');
  const count = useRef({ opened: 0, moves: 0 });
  const stage = useRef(null);
  const caller = useCaller({ place, calls, channels: CHANNELS, camera: true, connectWithinMs: CONNECT_WITHIN_MS, onDenied,
    onDone: reason => {
      logger.info('visit.ended', { callId: caller.callId, ...count.current, hear, voiceThere: there.voice, answered: there.answered });
      onDone(reason?.error ?? (Object.hasOwn(endings, reason) ? endings[reason] : 'The screen could not be opened. Check that it is on, and try again.'));
    },
    onMessage: useCallback(raw => {
      const heard = readVisitMessage(raw);
      if (heard?.type === 'here') setThere(heard);
      if (heard?.type === 'ask') setShared(now => (heard.layout ? arrange(now, heard.layout) : move(now, 'learner', heard.key, heard.at)));
    }, [move, readVisitMessage]) });
  const { live, sendMessage, camera, microphone, muted, finish } = caller;
  const talking = live && there.answered;

  const withCamera = Boolean(camera);
  useEffect(() => { if (live) sendMessage({ type: 'shared', shared, camera: withCamera }); }, [live, sendMessage, shared, withCamera]);
  useEffect(() => {
    if (!live || there.answered) return undefined;
    const timer = setTimeout(() => finish('no_answer'), ANSWER_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [finish, live, there.answered]);
  useEffect(() => {
    if (moved === null) return undefined;
    const timer = setTimeout(() => setMoved(null), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [moved]);

  const { activity, at, lead, layout } = shared;
  const open = item => {
    count.current.opened += 1;
    logger.info('visit.activity-opened', { callId: caller.callId, kind: item.kind, contentId: item.id });
    setShared(now => openActivity(now, item, crypto.randomUUID()));
  };
  const go = next => { count.current.moves += 1; setShared(now => move(now, 'teacher', activity.key, next)); };
  const offered = activity && activities.get(activity.kind), words = offered?.words;
  // What was done stays with the item, also when the call ends by itself.
  const did = offered?.summary?.(at, activity) ?? '';
  const { note } = lineup, openId = activity?.id;
  useEffect(() => { if (did) note(openId, did); }, [did, note, openId]);
  const voiceThere = moved ?? there.voice;

  return <section className="visit" aria-label={'Visit to ' + place.name}>
    <header>
      <h3>{place.name}</h3>
      <span role="status">{caller.reconnecting ? 'Reconnecting' : talking ? 'On the line' : live ? 'Ringing. Someone there must press Answer' : caller.answered ? 'Connecting' : 'Opening the screen'}</span>
      <Level label="Their sound here" value={hear} onChange={setHear} />
      <Level label="Your voice there" value={voiceThere ?? 100} disabled={!talking || voiceThere === null}
        onChange={voice => { setMoved(voice); sendMessage({ type: 'set', voice }); }} />
      <Button variant="secondary" density="compact" aria-pressed={muted} disabled={!microphone} onClick={() => caller.setMuted(now => !now)}>
        {microphone && !muted ? <IconMicrophone aria-hidden="true" size={18} /> : <IconMicrophoneOff aria-hidden="true" size={18} />} {muted ? 'Unmute' : 'Mute'}</Button>
      <Button variant="secondary" density="compact" aria-pressed={withCamera} onClick={caller.switchCamera}>
        {withCamera ? <IconVideoOff aria-hidden="true" size={18} /> : <IconVideo aria-hidden="true" size={18} />} {withCamera ? 'Stop camera' : 'Show my face'}</Button>
      <Button tone="danger" variant="secondary" density="compact" onClick={() => finish('left')}><IconPhoneOff aria-hidden="true" size={18} /> End</Button>
    </header>
    {caller.problem && <p role="alert">{caller.problem}</p>}
    <div className="visit__room" data-open={activity ? '' : undefined}>
      {activity && <div className="visit__stage" ref={stage}>
        <Material offered={offered} activity={activity} at={at} leading={lead === 'teacher'} onMove={go} />
        <div className="visit__controls">
          <strong>{activity.title}</strong>
          <span role="group" aria-label="On their screen"><small>Their screen</small>{Object.entries(layoutNames(offered)).map(([key, label]) =>
            <Button key={key} density="compact" variant="secondary" aria-pressed={layout === key} onClick={() => setShared(now => arrange(now, key))}>{label}</Button>)}</span>
          <Button density="compact" variant="secondary" aria-pressed={lead === 'learner'} onClick={() => setShared(now => handOver(now, lead === 'teacher' ? 'learner' : 'teacher'))}>
            <IconArrowsExchange aria-hidden="true" size={18} /> {lead === 'teacher' ? words.give : words.take}</Button>
          <Button density="compact" variant="secondary" aria-label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : stage.current.requestFullscreen()).catch(() => {})}>
            <IconMaximize aria-hidden="true" size={18} /></Button>
          <Button density="compact" variant="secondary" onClick={() => setShared(closeActivity())}><IconX aria-hidden="true" size={18} /> {words.close}</Button>
        </div>
      </div>}
      <div className="visit__faces">
        <figure><Face stream={there.camera ? caller.remoteStream : null} label={'Camera in ' + place.name} />
          <figcaption>{place.name}{talking && !there.camera && (there.cameraFailed ? ' · the camera did not open' : ' · camera off')}{talking && !there.mic && ' · microphone off'}</figcaption></figure>
        {camera && <figure><Face stream={camera} label="Your camera" mirrored /><figcaption>You</figcaption></figure>}
      </div>
      <Lineup activities={activities} lineup={lineup} openId={openId} onOpen={open} />
    </div>
    <Voice stream={caller.remoteStream} level={hear} onBlocked={() => logger.warn('visit.voice-blocked', { callId: caller.callId })} />
  </section>;
}
