import { Voice } from '../parts.jsx';
import { useCall } from './CallSession.jsx';

/** Mount capture hooks in a child so the device stays closed until someone answers. */
export function CallMediaElements({ videoRef, level, onBlocked, children }) {
  const { remoteStream, answered } = useCall();
  if (!answered) return null;
  return <>
    {children}
    {videoRef && <video ref={videoRef} hidden muted playsInline />}
    <Voice stream={remoteStream} level={level} onBlocked={onBlocked} />
  </>;
}
