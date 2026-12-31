import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../frontend/src/lib/logging/Logger.js';
import { createCallQuality, SAMPLE_MS } from './callQuality.js';
import { useCallSignaling } from './useCallSignaling.js';
import { useWebRTCPeer } from './useWebRTCPeer.js';

// Retry at 2, 5 and 10 seconds from the drop, then every 15 seconds.
const RETRY_DELAYS = [2_000, 3_000, 5_000];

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
 * @param {(reason: string) => void} [call.onEnd] the other end hung up, or the station expired the lease
 */
export function useCallLine({ role, session: suppliedSession, audio = null, video = null, channels, onMessage, onEnd }) {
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
  const wasLive = useRef(null);
  const [endedId, setEndedId] = useState(null);
  const ended = suppliedSession != null && suppliedSession.callId === endedId;
  const session = ended ? null : suppliedSession;
  const live = Boolean(session) && connection === 'connected' && peer.dataOpen;
  // Two terminal events can arrive before React tears down the subscription.
  const finishing = useRef(null);
  const finish = useCallback(reason => {
    if (!session || finishing.current === session.callId) return;
    finishing.current = session.callId;
    setEndedId(session.callId);
    latest.current.onEnd?.(reason);
  }, [session]);

  // replaceTrack(null) can leave the receiver live and unmuted. Tell the screen what is actually sent.
  const [callerMedia, setCallerMedia] = useState({ camera: false, voice: false });
  const camera = Boolean(video), voice = Boolean(audio);
  const signaling = useCallSignaling({ role, session, peer, onEvent: event => {
    if (event.type === 'mute-state' && role === 'tv') {
      setCallerMedia({ camera: event.camera === true, voice: event.voice === true });
    }
    if (event.type === 'tv-waiting') signaling.send('mute-state', { camera, voice });
    if (event.type === 'invalid-credential') finish('lost');
    if (event.type === 'hangup') finish(event.reason || 'hangup');
  } });
  const { rebuild, send } = signaling;

  useEffect(() => {
    if (live && role === 'phone') send('mute-state', { camera, voice });
  }, [camera, live, role, send, voice]);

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

  const rebuildLine = useCallback(() => {
    logger.warn('call-line.rebuilding', { callId: session.callId });
    rebuild().catch(error => logger.warn('call-line.rebuild-failed', { reason: error.message }));
  }, [logger, rebuild, session]);

  useEffect(() => {
    if (!session) return;
    if (connection === 'connected') send('media-verified', {});
    if (connection === 'failed' && role === 'phone' && wasLive.current !== session.callId) rebuildLine();
  }, [connection, rebuildLine, role, send, session]);

  // A reload loses local history, even when this lease is already recovering.
  if (live || session?.wasActive) wasLive.current = session.callId;
  const down = Boolean(session) && !live && wasLive.current === session.callId;
  useEffect(() => {
    // Only the caller offers. A new peer cycles through new/connecting/failed,
    // so keep one timer across those transitions until the line is live again.
    if (!down || role !== 'phone') return;
    let attempt = 0;
    const retry = () => {
      rebuildLine();
      timer = setTimeout(retry, RETRY_DELAYS[++attempt] ?? 15_000);
    };
    let timer = setTimeout(retry, RETRY_DELAYS[attempt]);
    return () => clearTimeout(timer);
  }, [down, rebuildLine, role]);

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

  const hangUp = useCallback(reason => send('hangup', { reason }), [send]);
  return { pcRef: base.pcRef, callerMedia, live, ended, reconnecting: down, remoteStream: session ? peer.remoteStream : null, sendMessage: base.sendData, hangUp };
}
