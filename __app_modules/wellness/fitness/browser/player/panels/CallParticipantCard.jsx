import { useEffect, useState } from 'react';
import { IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { CallStage, InCall, useCall, useSpeaking } from '../../../../../../__capabilities/calling/browser/session.mjs';
import { CallVideo } from '../../../../../../__capabilities/calling/browser/public.mjs';
import { useCallPlace } from '../../call/callPlaces.js';
import { useItemInMain } from '../../call/useItemInMain.js';

const BUTTONS_MS = 5_000;

/**
 * Whoever is calling, among the people working out. A tap shows the way out for five seconds.
 *
 * @param {'sidebar'|'rail'|'float'} kind the place this is in. Only the best place on the page draws anything
 */
export default function CallParticipantCard({ kind, active = true }) {
  const mine = useCallPlace('card', { kind, active });
  return mine ? <InCall>{call => <Card kind={kind} {...call} />}</InCall> : null;
}

function Card({ kind, answered, name, person, problem, micOn, setMicOn, compactItem }) {
  const call = useCall();
  const speaking = useSpeaking();
  const small = useItemInMain(compactItem) === false && kind !== 'rail';
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setOpen(false), BUTTONS_MS);
    return () => clearTimeout(timer);
  }, [open, micOn]);

  const portrait = person && <span className="call-participant__portrait" aria-hidden="true"><ProfileAvatar id={person} name={name} size={256} /></span>;
  const stream = answered && call.callerMedia.camera ? call.remoteStream : null;
  const said = !answered ? null : call.reconnecting ? 'Reconnecting' : problem;
  const buttons = !answered || open;
  return <section className={'call-participant call-participant--' + kind} role={answered ? undefined : 'alert'} aria-label={answered ? 'Call with ' + name : name + ' is calling'} data-no-fullscreen="">
    <button type="button" className="call-participant__face" disabled={!answered} data-speaking={(answered && speaking) || undefined}
      aria-expanded={open} aria-label={answered ? name + ', on the line' : name} onClick={() => setOpen(now => !now)}>
      <CallVideo stream={stream} label={name}>{portrait}</CallVideo>
      <span className="call-participant__name" aria-hidden="true">{answered ? name : name + ' is calling'}</span>
    </button>
    {said && <p className="call-participant__say" role="status">{said}</p>}
    {buttons && <div className="call-participant__buttons">{answered ? <>
      <button type="button" aria-pressed={!micOn} onClick={() => setMicOn(!micOn)}>{micOn ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}<span>{micOn ? 'Mute' : 'Unmute'}</span></button>
      <button type="button" className="call-participant__leave" onClick={() => call.leave()}><IconPhoneOff aria-hidden="true" /><span>Leave the call</span></button>
    </> : <>
      <button type="button" className="call-participant__answer" onClick={call.answer}><IconPhone aria-hidden="true" /><span>Answer</span></button>
      <button type="button" onClick={call.refuse}><IconPhoneOff aria-hidden="true" /><span>Not now</span></button>
    </>}</div>}
    <CallStage compact active={answered && small} className="call-participant__stage" />
  </section>;
}
