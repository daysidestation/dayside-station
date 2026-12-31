import { IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff } from '@tabler/icons-react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { CallVideo } from '../../../../../__capabilities/calling/browser/public.mjs';
import { CallStage, InCall, useCall, useCallHost, useCallStage, useInCall, useSpeaking } from '../../../../../__capabilities/calling/browser/session.mjs';
import './callerSeat.scss';

const ROOM = Object.freeze({ main: false, compact: true });

/** The partner's place at a board that is open on a page of its own. Someone who calls meanwhile sits there, and the board stays. */
export function PartnerPlace({ partnerId, children }) {
  useCallHost({ app: 'chess', places: ROOM, canShell: false });
  if (!useInCall()) return children;
  return <InCall>{call => <>{call.person !== partnerId && children}<CallerSeat {...call} /></>}</InCall>;
}

function CallerSeat({ answered, name, person, compactItem }) {
  const call = useCall();
  const { micOn, setMicOn, capture: { problem } } = call;
  const { stage } = useCallStage();
  const speaking = useSpeaking();
  const said = !answered ? 'is calling' : call.reconnecting ? 'Reconnecting' : problem ?? 'On the line';
  return <section className="caller-seat" role={answered ? undefined : 'alert'} aria-label={answered ? 'Call with ' + name : name + ' is calling'}>
    <span className="caller-seat__face" data-speaking={(answered && speaking) || undefined}>
      <CallVideo stream={answered && call.callerMedia.camera ? call.remoteStream : null} label={name}>
        {person && <span className="caller-seat__portrait" aria-hidden="true"><ProfileAvatar id={person} name={name} size={256} /></span>}</CallVideo></span>
    <strong>{name}</strong><span role="status">{said}</span>
    <div className="caller-seat__keys">{answered ? <>
      <button type="button" aria-pressed={!micOn} onClick={() => setMicOn(!micOn)}>{micOn ? <IconMicrophone aria-hidden="true" /> : <IconMicrophoneOff aria-hidden="true" />}{micOn ? 'Mute' : 'Unmute'}</button>
      <button type="button" onClick={() => call.leave()}><IconPhoneOff aria-hidden="true" />Leave the call</button>
    </> : <>
      <button type="button" className="caller-seat__answer" onClick={call.answer}><IconPhone aria-hidden="true" />Answer</button>
      <button type="button" onClick={call.refuse}><IconPhoneOff aria-hidden="true" />Not now</button>
    </>}</div>
    <CallStage compact active={answered && compactItem && stage.size !== 'away'} className="caller-seat__stage" />
  </section>;
}
