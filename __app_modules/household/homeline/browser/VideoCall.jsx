import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { VideoCallShape } from './LaunchShapes.jsx';
import React, { useRef, useEffect, useMemo, useState } from 'react';
import { DaysideAPI } from "../../../../frontend/src/lib/api.mjs";
import { useDeviceConfig } from "../../../../frontend/src/lib/hooks/useDeviceConfig.js";
import { useCallSignaling, useMediaHealth, useWebRTCPeer } from '../../../../__capabilities/calling/browser/public.mjs';
import { useEchoReference, useScreenMedia } from '../../../../__capabilities/calling/browser/screen-media.mjs';
import { createMuteStateKeeper } from "./call/muteSeq.js";
import getLogger from "../../../../frontend/src/lib/logging/Logger.js";
import "./VideoCall.scss";

export default function VideoCall({ deviceId, clear }) {
  if (!deviceId) {
    return <p className="videocall-tv__no-screen">Video calls open on a household screen. This browser is not set up as one.</p>;
  }
  return <ScreenVideoCall deviceId={deviceId} clear={clear} />;
}

function ScreenVideoCall({ deviceId, clear }) {
  const { devices, loading, hasResult, error } = useDeviceConfig({
    retryTransient: false,
    clearDataOnError: true,
  });
  const inputConfig = loading && !hasResult ? undefined : devices[deviceId]?.input || null;
  return <DeviceVideoCall key={deviceId} deviceId={deviceId} clear={clear} inputConfig={inputConfig} configError={error} />;
}

function DeviceVideoCall({ deviceId, clear, inputConfig, configError }) {
  const logger = useMemo(() => getLogger().child({ component: 'VideoCall', deviceId }), [deviceId]);

  const configLoaded = inputConfig !== undefined;
  useEffect(() => {
    if (!configLoaded) return;
    if (configError) logger.warn('device-config-fetch-failed', { error: configError.message });
    else logger.info('device-input-config', { deviceId, hasAudioBridge: !!inputConfig?.audio_bridge });
  }, [configLoaded, configError, inputConfig, deviceId, logger]);

  const { videoRef, stream, mergedStream, bridge, bridgeActive, cameraError } = useScreenMedia(inputConfig);

  const peer = useWebRTCPeer(mergedStream);
  const { connectionState } = peer;
  const [callSession, setCallSession] = useState(null);
  const [remoteMuteState, setRemoteMuteState] = useState({ audioMuted: false, videoMuted: false });
  const muteKeeperRef = useRef(null);
  if (!muteKeeperRef.current) muteKeeperRef.current = createMuteStateKeeper();
  const peerConnected = connectionState === 'connected';
  const status = peerConnected ? 'connected' : callSession ? 'connecting' : 'waiting';
  const signaling = useCallSignaling({
    role: 'tv', session: callSession, peer,
    onEvent: event => {
      if (event.type === 'mute-state') {
        const next = muteKeeperRef.current.accept(event);
        if (next) setRemoteMuteState(next);
        else logger.debug('mute-state.stale', { seq: event.seq });
      }
      if (event.type === 'hangup') { peer.reset(); setCallSession(null); clear?.(); }
    },
  });
  const [iceError, setIceError] = useState(null);
  // Why the TV is still waiting. On 2026-09-08 the join was refused 23 times
  // in a row and the camera denied, and the screen said only "Waiting" — which
  // from the sofa is indistinguishable from a crash.
  const [joinError, setJoinError] = useState(null);
  const [, setStatusVisible] = useState(true);
  const [callDuration, setCallDuration] = useState(0);

  const remoteVideoRef = useRef(null);

  // The lease only becomes active once BOTH peers have reported live media.
  // Until 2026-09-08 only the phone did, so every call was still in its
  // 180s setup window when the server expired it and restored the TV —
  // a connected call died at three minutes. Same monitor as the phone, one
  // report per verified result per peer revision.
  const health = useMediaHealth(peer, peerConnected, remoteVideoRef);
  const verifiedSentRef = useRef(null);
  useEffect(() => { verifiedSentRef.current = null; }, [callSession]);
  useEffect(() => {
    if (!callSession || !health.verified || !(health.audio || health.video)) return;
    const key = `${signaling.revisionRef.current}:${health.audio}:${health.video}`;
    if (verifiedSentRef.current === key) return;
    verifiedSentRef.current = key;
    const delivered = signaling.send('media-verified', { audio: health.audio, video: health.video });
    logger.info('media-verified', { callId: callSession.callId, audio: health.audio, video: health.video, delivered });
  }, [callSession, health, logger, signaling]);

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const join = async () => {
      try {
        const active = await DaysideAPI(`api/v1/homeline/devices/${deviceId}/join-active`, {}, 'POST');
        if (cancelled) return;
        setJoinError(null);
        if (active) {
          setCallSession({ ...active, peerId: active.tvPeerId, credential: active.tvCredential, peerRevision: 0 });
          logger.info('lease.joined', { callId: active.callId, attemptId: active.attemptId, dispatchId: active.dispatchId });
          return;
        }
      } catch (error) {
        if (!cancelled) {
          logger.warn('lease.join.failed', { reason: error.message });
          setJoinError(/DEVICE_ID_MISMATCH/.test(error.message) ? 'This screen is not recognised as the call TV'
            : 'Cannot reach the call service');
        }
      }
      if (!cancelled) timer = setTimeout(join, 2_000);
    };
    void join();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [deviceId, logger]);

  // Log mount/unmount
  useEffect(() => {
    logger.info('mounted', { deviceId });
    return () => logger.info('unmounted', { deviceId });
  }, [logger, deviceId]);

  // Log status transitions
  useEffect(() => {
    logger.debug('status-change', { status, peerConnected, bridgeStatus: bridge.status });
  }, [logger, status, peerConnected, bridge.status]);

  // React to ICE connection failures — auto-clear after 10s
  useEffect(() => {
    if (connectionState === 'failed') {
      logger.error('ice-connection-failed', { deviceId });
      setIceError('Connection lost');
      const timer = setTimeout(() => clear(), 10000);
      return () => clearTimeout(timer);
    } else if (connectionState === 'connected') {
      setIceError(null);
    }
  }, [connectionState, clear, deviceId, logger]);

  // Auto-hide status overlay 3s after connecting
  useEffect(() => {
    if (peerConnected) {
      const timer = setTimeout(() => setStatusVisible(false), 3000);
      return () => clearTimeout(timer);
    }
    setStatusVisible(true);
  }, [peerConnected]);

  // Call duration timer
  useEffect(() => {
    if (!peerConnected) {
      setCallDuration(0);
      return;
    }
    const interval = setInterval(() => setCallDuration(d => d + 1), 1000);
    return () => clearInterval(interval);
  }, [peerConnected]);

  // Volume ducking is the server's job: it reads the TV's level when the call
  // goes active, ducks to 5 and puts the level back on call end or when this
  // page stops heartbeating for 60 s (CallVolumeHold). The page does neither,
  // so a page that dies mid-call can no longer leave the TV at 5.

  useEchoReference({ remoteStream: peer.remoteStream, bridge, active: bridgeActive, logger });

  // Attach remote stream to video element
  useEffect(() => {
    if (remoteVideoRef.current && peer.remoteStream) {
      const tracks = peer.remoteStream.getTracks();
      logger.info('remote-stream-attached', { tracks: tracks.map(t => ({ kind: t.kind, enabled: t.enabled })) });
      remoteVideoRef.current.srcObject = peer.remoteStream;
    }
  }, [logger, peer.remoteStream]);

  // Re-sync local camera stream to video element.
  // useWebcamStream sets srcObject on stream acquisition, but if the
  // element wasn't ready or layout changed, this ensures it stays in sync.
  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = new MediaStream(stream.getVideoTracks());
    }
  }, [stream, videoRef]);

  // Escape to exit
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' || e.key === 'XF86Back') {
        clear?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [clear]);

  const timing = useLoadingRegion('videocall', 'join', joinError || iceError ? 'failed' : callSession ? 'loaded' : 'loading');
  const formatDuration = (s) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  return (
    <div className={`videocall-tv ${peerConnected ? 'videocall-tv--connected' : ''}`}>
      {/* Local: TV landscape camera — always mounted */}
      {!callSession && !joinError && !iceError && <DataSlot timing={timing} name="VideoCall" outcome="loading" placeholder={VideoCallShape}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />}
      <div className="videocall-tv__local-panel">
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="videocall-tv__video"
          style={{ transform: 'scaleX(-1)' }}
        />
      </div>

      {/* Remote: phone portrait video — always mounted, hidden until connected via CSS */}
      <div className="videocall-tv__remote-panel">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="videocall-tv__video videocall-tv__video--portrait"
        />
        {peerConnected && remoteMuteState.videoMuted && (
          <div className="videocall-tv__video-off">Camera off</div>
        )}
      </div>

      {/* Call info bar — replaces old status overlay in connected mode */}
      <div className="videocall-tv__info-bar">
        {iceError ? (
          <span className="videocall-tv__info-error">{iceError}</span>
        ) : (
          <span className="videocall-tv__info-status">
            {status === 'waiting' && 'Home Line \u2014 Waiting'}
            {status === 'connecting' && 'Connecting...'}
            {status === 'connected' && 'Connected'}
          </span>
        )}
        {!peerConnected && joinError && (
          <span className="videocall-tv__info-error">{joinError}</span>
        )}
        {!peerConnected && cameraError && (
          <span className="videocall-tv__info-error">TV camera unavailable</span>
        )}
        {peerConnected && (
          <span className="videocall-tv__info-duration">{formatDuration(callDuration)}</span>
        )}
        {peerConnected && remoteMuteState.audioMuted && (
          <span className="videocall-tv__info-muted">Phone audio muted</span>
        )}
      </div>

    </div>
  );
}
