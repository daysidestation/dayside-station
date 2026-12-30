import { useMemo, useRef } from 'react';
import { useWebRTCPeer } from './useWebRTCPeer.js';

// An accepted two-browser call: the local-only peer, without a lease, a wake,
// device presence or retries.
export function useConversationPeer() {
  const peer = useWebRTCPeer(null);
  const current = useRef(peer);
  current.current = peer;
  const control = useMemo(() => ({
    start(send, directions) {
      const early = [];
      let ready = false;
      const channels = directions.map((direction, index) => ({ kind: index === 0 ? 'audio' : 'video', direction }));
      const ice = ({ candidate, sdpMid, sdpMLineIndex }) => send({ type: 'ice', candidate, sdpMid, sdpMLineIndex });
      current.current.onIceCandidate(candidate => ready ? ice(candidate) : early.push(candidate));
      return async ({ type, sdp, candidate, sdpMid, sdpMLineIndex }) => {
        const rtc = current.current;
        if (type === 'answer') return rtc.handleAnswer({ type, sdp });
        if (type === 'ice') return rtc.addIceCandidate({ candidate, sdpMid, sdpMLineIndex });
        const description = type === 'offer' ? await rtc.handleOffer({ type, sdp }, { channels }) : await rtc.createOffer({ channels });
        if (!description) return;
        send({ type: description.type, sdp: description.sdp });
        ready = true;
        early.forEach(ice);
      };
    },
    channel(index) { return current.current.pcRef.current?.getTransceivers()[index]; },
    connected() { return current.current.pcRef.current?.connectionState === 'connected'; },
    reset() {
      current.current.onIceCandidate(null);
      current.current.reset();
    },
  }), []);
  return { control, connection: peer.connectionState };
}
