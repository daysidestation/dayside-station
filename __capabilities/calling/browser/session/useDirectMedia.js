import { useCallback, useRef, useState } from 'react';
import { useCallLine } from '../useCallLine.js';

const bothWays = ['audio', 'video'].map(kind => ({ kind, direction: 'sendrecv' }));

/** The page owns the local tracks. Pass null to stop sending one without closing it. */
export function useDirectMedia({ session, end, channels = bothWays, onEnd, onMessage, audio, video }) {
  const [voice, setVoice] = useState(null);
  const [camera, setCamera] = useState(null);
  const put = useCallback((kind, track) => {
    if (kind === 'voice') setVoice(track);
    if (kind === 'camera') setCamera(track);
  }, []);

  const listeners = useRef(new Set());
  const listenDirect = useCallback(listener => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  const line = useCallLine({
    role: end === 'caller' ? 'phone' : 'tv', session, channels, onEnd,
    audio: audio === undefined ? voice : audio,
    video: video === undefined ? camera : video,
    onMessage: message => { onMessage?.(message); listeners.current.forEach(listener => listener(message)); },
  });

  return {
    ...line,
    state: !session || line.ended ? 'idle' : line.live ? 'live' : line.reconnecting ? 'reconnecting' : 'connecting',
    theirs: {
      voice: line.remoteStream?.getAudioTracks()[0] ?? null,
      camera: line.remoteStream?.getVideoTracks()[0] ?? null,
    },
    put, sendDirect: line.sendMessage, listenDirect,
  };
}
