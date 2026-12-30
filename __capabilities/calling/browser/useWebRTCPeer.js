import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import getLogger from '../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'useWebRTCPeer' });
  return _logger;
}

// Both ends are on the house network, so they find each other there. No outside
// server is asked for anything: a STUN lookup would tell one the house's address.
const LOCAL_ONLY = { iceServers: [] };

/** `data`: also carry small messages, in order. Both ends must ask for it. */
export const useWebRTCPeer = (localStream, { data = false } = {}) => {
  const pcRef = useRef(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [connectionState, setConnectionState] = useState('new');
  const [dataOpen, setDataOpen] = useState(false);
  const dataRef = useRef(null);
  const dataCallbackRef = useRef(null);
  const iceCandidateCallbackRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const revisionRef = useRef(0);

  const createPC = useCallback(() => {
    if (pcRef.current) {
      logger().debug('pc-closing-previous', { state: pcRef.current.connectionState });
      pcRef.current.close();
    }

    const pc = new RTCPeerConnection(LOCAL_ONLY);
    pcRef.current = pc;

    if (data) {
      setDataOpen(false);
      // Agreed in advance, so neither end waits to be told about it.
      const channel = pc.createDataChannel('messages', { negotiated: true, id: 1 });
      dataRef.current = channel;
      const reflect = () => { if (dataRef.current === channel) setDataOpen(channel.readyState === 'open'); };
      channel.onopen = reflect;
      channel.onclose = reflect;
      channel.onmessage = ({ data: raw }) => {
        if (dataRef.current !== channel) return;
        let message;
        try { message = JSON.parse(raw); } catch { return; }
        dataCallbackRef.current?.(message);
      };
    }

    if (localStream) {
      const tracks = localStream.getTracks();
      tracks.forEach(track => {
        pc.addTrack(track, localStream);
      });
      logger().info('pc-created', { tracks: tracks.map(t => ({ kind: t.kind, label: t.label, enabled: t.enabled })) });
    } else {
      logger().info('pc-created', { tracks: [] });
    }

    const remote = new MediaStream();
    setRemoteStream(remote);

    pc.ontrack = (event) => {
      if (pcRef.current !== pc) return;
      // Use event.track directly — event.streams[0] can be empty when the
      // remote sender has no track yet (e.g. TV answered sendrecv before
      // its camera started, so the SDP has no a=msid attribute).
      remote.addTrack(event.track);
      setRemoteStream(new MediaStream(remote.getTracks()));
      logger().info('remote-track-added', {
        kind: event.track.kind,
        enabled: event.track.enabled,
        muted: event.track.muted,
        readyState: event.track.readyState,
        totalTracks: remote.getTracks().length,
        streamCount: event.streams.length
      });
    };

    pc.onicecandidate = (event) => {
      if (pcRef.current === pc && event.candidate && iceCandidateCallbackRef.current) {
        iceCandidateCallbackRef.current(event.candidate);
      }
    };

    // INFO, not debug. Debug never leaves the browser (the shipped level is
    // info), so a call that never connected used to reach the log store as
    // silence — the one transition that says whether media came up at all was
    // invisible in production. There are a handful of these per call, and a
    // `failed`/`disconnected` is by definition worth a warn.
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      const state = pc.connectionState;
      setConnectionState(state);
      const detail = { state, ice: pc.iceConnectionState, signaling: pc.signalingState, gathering: pc.iceGatheringState };
      if (state === 'failed' || state === 'disconnected') logger().warn('connection-state', detail);
      else logger().info('connection-state', detail);
    };

    return pc;
  }, [data, localStream]);

  const createOffer = useCallback(async ({ revision = revisionRef.current, iceRestart = false, channels = [] } = {}) => {
    revisionRef.current = revision;
    pendingCandidatesRef.current = pendingCandidatesRef.current.filter(item => item.revision === revision);
    const pc = createPC();
    for (const { kind, direction } of channels) pc.addTransceiver(kind, { direction });
    const offer = await pc.createOffer({ iceRestart });
    await pc.setLocalDescription(offer);
    return offer;
  }, [createPC]);

  const handleOffer = useCallback(async (offer, { revision = revisionRef.current, channels } = {}) => {
    revisionRef.current = revision;
    pendingCandidatesRef.current = pendingCandidatesRef.current.filter(item => item.revision === revision);
    const pc = createPC();
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    if (pcRef.current !== pc) return;

    // If local tracks aren't ready yet (e.g. TV webcam still starting),
    // upgrade recvonly transceivers to sendrecv so the SDP answer
    // advertises bidirectional media. replaceTrack() will swap in real
    // tracks once the stream arrives — no renegotiation needed.
    const upgraded = [];
    pc.getTransceivers().forEach((t, index) => {
      if (channels) {
        t.direction = channels[index].direction;
      } else if (!t.sender.track && t.direction === 'recvonly') {
        t.direction = 'sendrecv';
        upgraded.push(t.receiver.track?.kind ?? 'unknown');
      }
    });
    if (upgraded.length > 0) {
      logger().info('transceivers-upgraded-sendrecv', { kinds: upgraded });
    }

    // Flush any ICE candidates that arrived before remote description was set
    const queued = pendingCandidatesRef.current.splice(0);
    if (queued.length > 0) {
      logger().debug('ice-candidates-flushed', { count: queued.length });
    }
    for (const { candidate: c } of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch (err) {
        logger().warn('ice-candidate-flush-failed', { error: err.message });
      }
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return answer;
  }, [createPC]);

  const handleAnswer = useCallback(async (answer, { revision = revisionRef.current } = {}) => {
    if (revision !== revisionRef.current) return;
    const pc = pcRef.current;
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(answer));
    if (pcRef.current !== pc) return;
    // Flush any ICE candidates that arrived before remote description was set
    const queued = pendingCandidatesRef.current.splice(0);
    if (queued.length > 0) {
      logger().debug('ice-candidates-flushed', { count: queued.length });
    }
    for (const { candidate: c } of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch (err) {
        logger().warn('ice-candidate-flush-failed', { error: err.message });
      }
    }
  }, []);

  const addIceCandidate = useCallback(async (candidate, revision = revisionRef.current) => {
    if (revision !== revisionRef.current) {
      logger().debug('ice-candidate-stale', { revision, currentRevision: revisionRef.current });
      return;
    }
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) {
      // PC not ready — queue for later flush
      pendingCandidatesRef.current.push({ revision, candidate });
      logger().debug('ice-candidate-queued', { queueLength: pendingCandidatesRef.current.length });
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      logger().warn('ice-candidate-failed', { error: err.message });
    }
  }, []);

  const onIceCandidate = useCallback((callback) => {
    iceCandidateCallbackRef.current = callback;
  }, []);

  const onData = useCallback((callback) => { dataCallbackRef.current = callback; }, []);

  /** False when the line is down: nothing is kept for later. */
  const sendData = useCallback((message) => {
    if (dataRef.current?.readyState !== 'open') return false;
    dataRef.current.send(JSON.stringify(message));
    return true;
  }, []);

  const reset = useCallback(() => {
    if (pcRef.current) {
      // Info, not debug: a close while an offer is still being built is
      // invisible otherwise, because Chrome never settles createOffer on a
      // closed connection. This line is what proves it happened.
      logger().info('pc-reset', {
        signalingState: pcRef.current.signalingState, connectionState: pcRef.current.connectionState,
      });
      pcRef.current.close();
      pcRef.current = null;
    }
    dataRef.current = null;
    setDataOpen(false);
    pendingCandidatesRef.current = [];
    setRemoteStream(null);
    setConnectionState('new');
  }, []);

  const restartIce = useCallback(async (revision = revisionRef.current) => {
    const pc = pcRef.current;
    if (!pc) return createOffer({ revision, iceRestart: true });
    revisionRef.current = revision;
    pc.restartIce?.();
    const offer = await pc.createOffer({ iceRestart: true });
    await pc.setLocalDescription(offer);
    return offer;
  }, [createOffer]);

  const rebuild = useCallback(async (revision = revisionRef.current + 1) => {
    reset();
    revisionRef.current = revision;
    return createOffer({ revision });
  }, [createOffer, reset]);

  // Sync local tracks to the peer connection whenever localStream changes.
  // Handles two cases:
  //  1. Late-bind: PC created before stream was ready (senders have null tracks)
  //  2. Device re-selection: stream identity changes after initial bind
  // Uses replaceTrack() so no renegotiation is needed.
  useEffect(() => {
    const pc = pcRef.current;
    if (!pc || !localStream || pc.connectionState === 'closed') return;

    const senders = pc.getSenders();
    if (senders.length === 0) return;

    const tracks = localStream.getTracks();
    
    for (const track of tracks) {
      const sender = senders.find(s => {
        if (!s.track) {
          // Empty slot — match by transceiver's expected kind to avoid
          // binding an audio track to a video sender (or vice versa).
          const tc = pc.getTransceivers().find(t => t.sender === s);
          return tc?.receiver?.track?.kind === track.kind;
        }
        return s.track.kind === track.kind && s.track.id !== track.id;
      });

      if (!sender) continue;

      const reason = sender.track ? 'device-reselect' : 'late-bind';
      sender.replaceTrack(track)
        .then(() => { logger().info('track-replaced', { kind: track.kind, reason }); })
        .catch(err => logger().warn('track-replace-failed', { kind: track.kind, error: err.message }));
    }

    if (tracks.length > 0) {
      logger().info('sync-tracks-to-pc', {
        trackCount: tracks.length,
        senderCount: senders.length,
        tracks: tracks.map(t => ({ kind: t.kind, label: t.label, id: t.id.slice(0, 8) })),
      });
    }
  }, [localStream]);

  useEffect(() => {
    return () => {
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
    };
  }, []);

  return useMemo(() => ({
    pcRef,
    remoteStream,
    connectionState,
    createOffer,
    handleOffer,
    handleAnswer,
    addIceCandidate,
    onIceCandidate,
    reset,
    restartIce,
    rebuild,
    revisionRef,
    dataOpen,
    onData,
    sendData,
  }), [remoteStream, connectionState, dataOpen, onData, sendData, createOffer, handleOffer, handleAnswer, addIceCandidate, onIceCandidate, reset, restartIce, rebuild]);
};
