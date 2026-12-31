import { useEffect, useRef, useState } from 'react';
import { IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { CallStage, InCall, useCall, useSpeaking } from '../../../../../../__capabilities/calling/browser/session.mjs';
import { CallVideo } from '../../../../../../__capabilities/calling/browser/public.mjs';
import { useCallPlace } from '../../call/callPlaces.js';
import { useItemInMain } from '../../call/useItemInMain.js';

const BUTTONS_MS = 5_000, TOLD_MS = 10_000;
let answeredHere = false; // the card may move to another place with the answer, and the keys go along

/**
 * Whoever is calling, among the people working out. A tap shows the way out for five seconds.
 *
 * @param {'sidebar'|'rail'|'float'} kind the place this is in. Only the best place on the page draws anything
 */
export default function CallParticipantCard({ kind, active = true }) {
  return <InCall>{call => <Placed kind={kind} active={active} {...call} />}</InCall>;
}

/** What there is to tell besides the name. Someone who has had time to read it is not told again. */
function useSaid(answered) {
  const { reconnecting, capture: { problem } } = useCall();
  const [told, setTold] = useState(null);
  useEffect(() => {
    if (!problem) return undefined;
    const timer = setTimeout(() => setTold(problem), TOLD_MS);
    return () => clearTimeout(timer);
  }, [problem]);
  return !answered ? null : reconnecting ? 'Reconnecting' : problem !== told ? problem : null;
}

function Placed({ kind, active, ...call }) {
  const said = useSaid(call.answered);
  // The rail has no room for words. Whatever has to be read goes to the card in the corner.
  const mine = useCallPlace('card', { kind, active: active && (kind !== 'rail' || (call.answered && !said)) });
  return mine ? <Card kind={kind} said={said} {...call} /> : null;
}

function Card({ kind, said, answered, name, person, compactItem }) {
  const call = useCall();
  const { micOn, setMicOn } = call;
  const face = useRef(null), buttonsRef = useRef(null);
  const speaking = useSpeaking();
  const small = useItemInMain(compactItem) === false && kind !== 'rail';
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => {
      if (buttonsRef.current?.contains(document.activeElement)) face.current.focus({ preventScroll: true });
      setOpen(false);
    }, BUTTONS_MS);
    return () => clearTimeout(timer);
  }, [open, micOn]);
  useEffect(() => {
    if (!answered || !answeredHere) return undefined;
    face.current.focus({ preventScroll: true });
    // Only a card that stays has taken the keys. One that gives way leaves them to the next.
    const timer = setTimeout(() => { answeredHere = false; }, 0);
    return () => clearTimeout(timer);
  }, [answered]);

  const portrait = person && <span className="call-participant__portrait" aria-hidden="true"><ProfileAvatar id={person} name={name} size={256} /></span>;
  const stream = answered && call.callerMedia.camera ? call.remoteStream : null;
  const buttons = !answered || open;
  return <section className={'call-participant call-participant--' + kind} role={answered ? undefined : 'alert'} aria-label={answered ? 'Call with ' + name : name + ' is calling'} data-no-fullscreen="">
    <button type="button" className="call-participant__face" ref={face} disabled={!answered} data-speaking={(answered && speaking) || undefined}
      aria-expanded={open} aria-label={answered ? name + ', on the line' : name} onClick={() => setOpen(now => !now)}>
      <CallVideo stream={stream} label={name}>{portrait}</CallVideo>
      <span className="call-participant__name" aria-hidden="true">{answered ? name : name + ' is calling'}</span>
    </button>
    {said && <p className="call-participant__say" role="status">{said}</p>}
    {buttons && <div className="call-participant__buttons" ref={buttonsRef}>{answered ? <>
      <button type="button" aria-pressed={!micOn} onClick={() => setMicOn(!micOn)}>{micOn ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}<span>{micOn ? 'Mute' : 'Unmute'}</span></button>
      <button type="button" className="call-participant__leave" onClick={() => call.leave()}><IconPhoneOff aria-hidden="true" /><span>Leave the call</span></button>
    </> : <>
      <button type="button" className="call-participant__answer" onClick={() => { answeredHere = true; call.answer(); }}><IconPhone aria-hidden="true" /><span>Answer</span></button>
      <button type="button" onClick={call.refuse}><IconPhoneOff aria-hidden="true" /><span>Not now</span></button>
    </>}</div>}
    <CallStage compact active={answered && small} className="call-participant__stage" />
  </section>;
}
