import { Voice } from '../parts.jsx';
import { useDuckWhile } from '../../../audio-mix/browser/public.js';
import { useCall } from './CallSession.jsx';
import { useSpeaking } from './useSpeaking.js';

/** What plays here goes softer while the other end talks. */
function DipWhileTheySpeak() {
  useDuckWhile(useSpeaking());
  return null;
}

/** Mount capture hooks in a child so the device stays closed until someone answers. */
export function CallMediaElements({ videoRef, level, onBlocked, children }) {
  const { remoteStream, answered } = useCall();
  if (!answered) return null;
  return <>
    {children}
    <DipWhileTheySpeak />
    {videoRef && <video ref={videoRef} hidden muted playsInline />}
    <Voice stream={remoteStream} level={level} onBlocked={onBlocked} />
  </>;
}
