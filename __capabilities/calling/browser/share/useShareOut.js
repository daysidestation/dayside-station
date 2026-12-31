import { useCallback, useEffect, useMemo, useRef } from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { useCallSignaling } from '../useCallSignaling.js';
import { useWebRTCPeer } from '../useWebRTCPeer.js';

/** A home network carries this easily; Chrome's own limit blurs moving pictures. */
const MAX_BITRATE = 12_000_000;

/**
 * The computer's end of a shared screen: one picture, and perhaps its sound, sent over a connection of its own.
 * Whoever uses this owns the capture and the session, and decides what a failure means.
 *
 * @param {object} share
 * @param {object|null} share.session the lease or attached share, with this end's `peerId` and `credential`
 * @param {MediaStream|null} share.stream
 * @param {() => void} [share.onLive] the picture is on its way, also after each rebuild
 * @param {() => void} [share.onFailed] the connection failed. `rebuild` tries again
 * @param {(event: object) => void} [share.onEvent] what the signaling says, such as `hangup`
 */
export function useShareOut({ session, stream, onLive, onFailed, onEvent }) {
  const logger = useMemo(() => getLogger().child({ component: 'useShareOut' }), []);
  const peer = useWebRTCPeer(stream);
  const latest = useRef({}); latest.current = { onLive, onFailed };
  const { send, rebuild } = useCallSignaling({ role: 'phone', session, peer, onEvent });
  const { connectionState: connection, pcRef, reset } = peer;

  useEffect(() => {
    if (!session) return;
    if (connection === 'failed') latest.current.onFailed?.();
    if (connection !== 'connected') return;
    send('media-verified', { video: true });
    for (const sender of pcRef.current?.getSenders() ?? []) {
      if (sender.track?.kind !== 'video') continue;
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) continue;
      parameters.encodings[0].maxBitrate = MAX_BITRATE;
      // Text must stay readable: a busy computer sends fewer pictures, never smaller ones.
      parameters.degradationPreference = 'maintain-resolution';
      sender.setParameters(parameters).catch(error => logger.warn('share-out.bitrate', { reason: error.message }));
    }
    latest.current.onLive?.();
  }, [connection, logger, pcRef, send, session]);

  const hangUp = useCallback(reason => send('hangup', { reason }), [send]);
  return { live: Boolean(session) && connection === 'connected', rebuild, hangUp, reset };
}
