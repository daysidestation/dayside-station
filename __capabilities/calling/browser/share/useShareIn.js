import { useCallback, useEffect, useRef } from 'react';
import { useCallSignaling } from '../useCallSignaling.js';
import { useWebRTCPeer } from '../useWebRTCPeer.js';

/** The computer closed the connection. One that is only rebuilding it sends a new offer well within this. */
const CLOSED_MS = 4_000;

/**
 * The screen's end of a shared screen. It sends nothing back, so it never asks for a camera or microphone.
 *
 * @param {object} share
 * @param {object|null} share.session the lease or attached share, with this end's `peerId` and `credential`
 * @param {(event: object) => void} [share.onEvent] what the signaling says, such as `hangup`
 * @param {() => void} [share.onClosed] the computer closed the connection and did not come back. The station may not
 *   have said so: it may have restarted since
 */
export function useShareIn({ session, onEvent, onClosed }) {
  const peer = useWebRTCPeer(null);
  const { send, revisionRef } = useCallSignaling({ role: 'tv', session, peer, onEvent });
  const { connectionState, pcRef, remoteStream } = peer;
  const live = connectionState === 'connected';
  const closed = useRef(onClosed); closed.current = onClosed;

  useEffect(() => {
    if (!live) return undefined;
    const connection = pcRef.current;
    const transport = connection?.getReceivers().find(receiver => receiver.transport)?.transport;
    if (!transport) return undefined;
    const onState = () => {
      if (transport.state !== 'closed') return;
      setTimeout(() => { if (pcRef.current === connection) closed.current?.(); }, CLOSED_MS);
    };
    transport.addEventListener('statechange', onState);
    return () => transport.removeEventListener('statechange', onState);
  }, [live, pcRef]);

  // The first picture is the proof. A page that sits still sends little after it, so bytes cannot be asked for.
  const shown = useRef(null);
  /** Call it as pictures load. True for the first one of each connection. */
  const verify = useCallback(() => {
    const revision = revisionRef.current;
    if (!session || shown.current === session.callId + ':' + revision) return false;
    shown.current = session.callId + ':' + revision;
    send('media-verified', { video: true });
    return true;
  }, [revisionRef, send, session]);

  const hangUp = useCallback(reason => send('hangup', { reason }), [send]);
  return { live, state: connectionState, stream: session ? remoteStream : null, verify, hangUp };
}
