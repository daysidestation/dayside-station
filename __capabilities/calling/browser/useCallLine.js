import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../frontend/src/lib/logging/Logger.js';
import { createCallQuality, SAMPLE_MS } from './callQuality.js';
import { useCallSignaling } from './useCallSignaling.js';
import { useWebRTCPeer } from './useWebRTCPeer.js';

/** A live line that stays down this long is over. The station lets its lease go after the same time. */
export const LINE_LOST_MS = 20_000;

/**
 * One end of a leased call between two open pages: voice, pictures and small messages.
 *
 * Every channel is agreed when the call starts, so a microphone or camera can be switched on or off at any time
 * by passing another track, and a call works with neither. Messages go over the same connection in order.
 *
 * @param {object} call
 * @param {'phone'|'tv'} call.role the caller, or the device that was called
 * @param {object|null} call.session the lease, with this end's `peerId` and `credential`
 * @param {MediaStreamTrack|null} [call.audio]
 * @param {MediaStreamTrack|null} [call.video]
 * @param {Array<{kind: string, direction: string}>} [call.channels] what the caller offers
 * @param {(message: object) => void} [call.onMessage]
 * @param {(reason: string) => void} [call.onEnd] the other end hung up, or the line was lost
 */
export function useCallLine({ role, session, audio = null, video = null, channels, onMessage, onEnd }) {
  const logger = useMemo(() => getLogger().child({ component: 'useCallLine', role }), [role]);
  const base = useWebRTCPeer(null, { data: true });
  const latest = useRef({});
  latest.current = { onMessage, onEnd, channels };
  const peer = useMemo(() => ({
    ...base,
    createOffer: options => base.createOffer({ ...options, channels: latest.current.channels }),
    rebuild: revision => { base.reset(); return base.createOffer({ revision, channels: latest.current.channels }); },
  }), [base]);
  const connection = peer.connectionState;
  const live = connection === 'connected' && peer.dataOpen;
  const wasLive = useRef(null);
  const liveRef = useRef(live); liveRef.current = live;
  const rebuilding = useRef(null);
  useEffect(() => () => clearTimeout(rebuilding.current), [session]);
  const [ended, setEnded] = useState(null); // the call id that is over
  const finish = useCallback(reason => {
    setEnded(session?.callId ?? null);
    latest.current.onEnd?.(reason);
  }, [session]);

  const signaling = useCallSignaling({ role, session, peer, onEvent: useCallback(event => {
    if (event.type === 'hangup') finish(event.reason || 'hangup');
    // The called page was reloaded: its old connection is gone, and it is ready for a new one.
    if (event.type === 'tv-waiting' && wasLive.current === session?.callId && !liveRef.current) {
      const { revisionRef } = signalingRef.current, before = revisionRef.current;
      clearTimeout(rebuilding.current);
      rebuilding.current = setTimeout(() => {
        if (!liveRef.current && revisionRef.current === before) void signalingRef.current.rebuild();
      }, 1_000);
    }
  }, [finish, session]) });
  const signalingRef = useRef(signaling); signalingRef.current = signaling;

  useEffect(() => { base.onData(message => latest.current.onMessage?.(message)); }, [base]);

  // The channels exist once an offer has been handled, which moves the connection's state.
  useEffect(() => {
    const wanted = { audio, video };
    for (const { sender, receiver } of base.pcRef.current?.getTransceivers() ?? []) {
      const { kind } = receiver.track;
      if ((sender.track ?? null) === wanted[kind]) continue;
      sender.replaceTrack(wanted[kind]).catch(error => logger.warn('call-line.track-failed', { kind, reason: error.message }));
    }
  }, [audio, video, base, connection, logger]);

  useEffect(() => {
    if (!session) return;
    if (connection === 'connected') signalingRef.current.send('media-verified', {});
    else if (connection === 'failed' && role === 'phone') {
      logger.warn('call-line.rebuilding', { callId: session.callId });
      signalingRef.current.rebuild().catch(error => logger.warn('call-line.rebuild-failed', { reason: error.message }));
    }
  }, [connection, logger, role, session]);

  if (live && session) wasLive.current = session.callId;
  const down = Boolean(session) && !live && wasLive.current === session.callId && ended !== session.callId;
  useEffect(() => {
    if (!down) return undefined;
    const timer = setTimeout(() => finish('lost'), LINE_LOST_MS);
    return () => clearTimeout(timer);
  }, [down, finish]);

  // One record of how the sound travelled for the whole call, and a warning while it is bad.
  const callId = session?.callId ?? null;
  const quality = useRef(null);
  useEffect(() => {
    if (!callId) return undefined;
    const startedAt = Date.now(), record = quality.current = createCallQuality();
    return () => logger.info('call-line.summary', { callId, seconds: Math.round((Date.now() - startedAt) / 1000), ...record.summary() });
  }, [callId, logger]);
  useEffect(() => {
    if (!live || !callId) return undefined;
    const look = async () => {
      const report = await base.pcRef.current?.getStats().catch(() => null);
      const change = report && quality.current?.sample(report);
      if (change) logger[change.state === 'good' ? 'info' : 'warn']('call-line.quality', { callId, ...change });
    };
    const timer = setInterval(look, SAMPLE_MS), first = setTimeout(look, 2_000);
    return () => { clearInterval(timer); clearTimeout(first); };
  }, [base, callId, live, logger]);

  useEffect(() => {
    if (!session) base.reset();
  }, [base.reset, session]); // eslint-disable-line react-hooks/exhaustive-deps

  const hangUp = useCallback(reason => signalingRef.current.send('hangup', { reason }), []);
  return { live, reconnecting: down, remoteStream: peer.remoteStream, sendMessage: base.sendData, hangUp };
}
