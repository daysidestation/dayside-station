import { useCallback, useRef } from 'react';
import { useCallLine } from '../useCallLine.js';

const bothWays = ['audio', 'video'].map(kind => ({ kind, direction: 'sendrecv' }));

/** The page owns the local tracks, `audio` and `video`. Pass null to stop sending one without closing it. */
export function useDirectMedia({ session, end, channels = bothWays, onEnd, onMessage, audio = null, video = null }) {
  const listeners = useRef(new Set());
  const listenDirect = useCallback(listener => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  const line = useCallLine({
    role: end === 'caller' ? 'phone' : 'tv', session, channels, onEnd,
    audio, video,
    onMessage: message => { onMessage?.(message); listeners.current.forEach(listener => listener(message)); },
  });

  return {
    ...line,
    state: !session || line.ended ? 'idle' : line.live ? 'live' : line.reconnecting ? 'reconnecting' : 'connecting',
    theirs: {
      voice: line.remoteStream?.getAudioTracks()[0] ?? null,
      camera: line.remoteStream?.getVideoTracks()[0] ?? null,
    },
    sendDirect: line.sendMessage, listenDirect,
  };
}
