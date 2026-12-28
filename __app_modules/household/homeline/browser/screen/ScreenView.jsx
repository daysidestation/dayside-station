/**
 * The screen's end of a shared computer screen: it joins the lease that opened
 * it, answers, and shows the picture. It sends nothing back, so it never asks
 * for a camera or microphone.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { getDeviceId } from '../../../../../frontend/src/lib/deviceIdentity.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useWebRTCPeer } from '../../../../../frontend/src/modules/Input/hooks/useWebRTCPeer.js';
import { useCallSignaling } from '../call/useCallSignaling.js';
import { useScreenPair } from '../../../../../__capabilities/screen-host/browser/companion.mjs';
import './ScreenView.scss';

const JOIN_RETRY_MS = 2_000;
/** Nobody is sharing to this screen, or the picture is gone and has not come back. */
const GIVE_UP_MS = 45_000;
/** The computer closed the connection. One that is only rebuilding it sends a new offer well within this. */
const CLOSED_MS = 4_000;

export default function ScreenView({ device, clear }) {
  if (!device) return <div className="screen-view"><p role="status">A shared screen opens on a household screen.</p></div>;
  // On a device with two screens `device` is the device, and this page joins as itself.
  const own = /^fleet:(.+)$/.exec(getDeviceId())?.[1] ?? device;
  return <JoinedScreen key={device} deviceId={own} clear={clear} />;
}

function JoinedScreen({ deviceId, clear }) {
  const logger = useMemo(() => getLogger().child({ component: 'ScreenView', deviceId }), [deviceId]);
  const [session, setSession] = useState(null);
  const video = useRef(null);
  const clearRef = useRef(clear); clearRef.current = clear;
  const peer = useWebRTCPeer(null);
  const live = peer.connectionState === 'connected';

  // Closed at the screen: the computer stops too. Declared before the signalling, whose own cleanup ends the session.
  const signalingRef = useRef(null);
  const hungUp = useRef(false);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  useEffect(() => () => { if (!hungUp.current) signalingRef.current?.send('hangup', { reason: 'closed_on_screen' }); }, []);

  const onEvent = useCallback(event => {
    if (event.type !== 'hangup') return;
    hungUp.current = true;
    clearRef.current?.();
  }, []);
  const signaling = useCallSignaling({ role: 'tv', session, peer, onEvent });
  signalingRef.current = signaling;

  // The TV was switched on or off and the other screen in the room has charge. This one is muted and
  // perhaps dark, so the share ends here and the computer says why. It waits for the line, to be heard.
  const { lead } = useScreenPair(deviceId);
  useEffect(() => {
    if (lead || !live) return;
    hungUp.current = true;
    logger.info('screen-view.not-in-charge', {});
    signalingRef.current?.send('hangup', { reason: 'other_screen' });
    clearRef.current?.();
  }, [lead, live, logger]);

  useEffect(() => {
    let cancelled = false, timer;
    const join = async () => {
      try {
        const lease = await DaysideAPI(`api/v1/homeline/devices/${encodeURIComponent(deviceId)}/join-active`, {}, 'POST');
        if (cancelled) return;
        if (lease?.callId) {
          logger.info('screen-view.joined', { callId: lease.callId });
          setSession({ ...lease, peerId: lease.tvPeerId, credential: lease.tvCredential, peerRevision: 0 });
          return;
        }
      } catch (error) {
        logger.warn('screen-view.join-failed', { reason: error.message });
      }
      if (!cancelled) timer = setTimeout(join, JOIN_RETRY_MS);
    };
    void join();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [deviceId, logger]);

  useEffect(() => {
    if (live) return undefined;
    const timer = setTimeout(() => {
      logger.warn('screen-view.gave-up', { state: peer.connectionState });
      clearRef.current?.();
    }, GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [live, logger]); // eslint-disable-line react-hooks/exhaustive-deps

  // The computer's hangup comes through the station, which may have restarted since. Its closing the connection
  // is heard here directly.
  useEffect(() => {
    if (!live) return undefined;
    const connection = peer.pcRef.current;
    const transport = connection?.getReceivers().find(receiver => receiver.transport)?.transport;
    if (!transport) return undefined;
    const onState = () => {
      if (transport.state !== 'closed') return;
      setTimeout(() => {
        if (gone.current || hungUp.current || peer.pcRef.current !== connection) return;
        hungUp.current = true;
        logger.info('screen-view.closed-by-computer', {});
        clearRef.current?.();
      }, CLOSED_MS);
    };
    transport.addEventListener('statechange', onState);
    return () => transport.removeEventListener('statechange', onState);
  }, [live, logger]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const element = video.current;
    if (!element || !peer.remoteStream) return;
    element.srcObject = peer.remoteStream;
    // A browser that refuses sound before a press still shows the picture.
    // Any other refusal is this effect running again with a newer stream, which plays by itself.
    element.play()?.catch?.(error => {
      if (error.name !== 'NotAllowedError') return;
      logger.warn('screen-view.muted', {});
      element.muted = true;
      element.play()?.catch?.(() => {});
    });
  }, [logger, peer.remoteStream]);

  // The first picture is the proof. A page that sits still sends little after it, so bytes cannot be asked for.
  const shown = useRef(null);
  const onPicture = () => {
    const revision = signaling.revisionRef.current;
    if (!session || shown.current === revision) return;
    shown.current = revision;
    signaling.send('media-verified', { video: true });
    logger.info('screen-view.showing', { callId: session.callId, width: video.current?.videoWidth, height: video.current?.videoHeight });
  };

  return (
    <div className="screen-view">
      <video ref={video} autoPlay playsInline onLoadedData={onPicture} aria-label="Shared screen" />
      {!live && <p role="status">{session ? 'Connecting to the shared screen' : 'Waiting for the shared screen'}</p>}
    </div>
  );
}
