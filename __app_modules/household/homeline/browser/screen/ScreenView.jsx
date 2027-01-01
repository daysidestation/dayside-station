import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { ScreenViewShape } from '../LaunchShapes.jsx';
/**
 * The screen's end of a shared computer screen: it joins the lease that opened
 * it, answers, and shows the picture. It sends nothing back, so it never asks
 * for a camera or microphone.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { getDeviceId } from '../../../../../frontend/src/lib/deviceIdentity.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { SharedPicture, useShareIn } from '../../../../../__capabilities/calling/browser/public.mjs';
import { useScreenPair } from '../../../../../__capabilities/screen-host/browser/companion.mjs';
import './ScreenView.scss';

const JOIN_RETRY_MS = 2_000;
/** Nobody is sharing to this screen, or the picture is gone and has not come back. */
const GIVE_UP_MS = 45_000;

export default function ScreenView({ device, clear }) {
  if (!device) return <div className="screen-view"><p role="status">A shared screen opens on a household screen.</p></div>;
  // On a device with two screens `device` is the device, and this page joins as itself.
  const own = /^fleet:(.+)$/.exec(getDeviceId())?.[1] ?? device;
  return <JoinedScreen key={device} deviceId={own} clear={clear} />;
}

function JoinedScreen({ deviceId, clear }) {
  const logger = useMemo(() => getLogger().child({ component: 'ScreenView', deviceId }), [deviceId]);
  const [session, setSession] = useState(null);
  const clearRef = useRef(clear); clearRef.current = clear;
  // Closed at the screen: the computer stops too. Declared before the signaling, whose own cleanup ends the session.
  const shareRef = useRef(null);
  const hungUp = useRef(false);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  useEffect(() => () => { if (!hungUp.current) shareRef.current?.hangUp('closed_on_screen'); }, []);

  const share = useShareIn({
    session,
    onEvent: event => {
      if (event.type !== 'hangup') return;
      hungUp.current = true;
      clearRef.current?.();
    },
    onClosed: () => {
      if (gone.current || hungUp.current) return;
      hungUp.current = true;
      logger.info('screen-view.closed-by-computer', {});
      clearRef.current?.();
    },
  });
  shareRef.current = share;
  const { live, state, verify } = share;

  // The TV was switched on or off and the other screen in the room has charge. This one is muted and
  // perhaps dark, so the share ends here and the computer says why. It waits for the line, to be heard.
  const { lead } = useScreenPair(deviceId);
  useEffect(() => {
    if (lead || !live) return;
    hungUp.current = true;
    logger.info('screen-view.not-in-charge', {});
    shareRef.current?.hangUp('other_screen');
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
      logger.warn('screen-view.gave-up', { state });
      clearRef.current?.();
    }, GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [live, logger]); // eslint-disable-line react-hooks/exhaustive-deps

  const timing = useLoadingRegion('screen-view', 'join', session ? 'loaded' : 'loading');
  const onPicture = video => {
    if (verify()) logger.info('screen-view.showing', { callId: session.callId, width: video.videoWidth, height: video.videoHeight });
  };

  return (
    <div className="screen-view">
      {!session && <DataSlot timing={timing} name="ScreenView" outcome="loading" placeholder={ScreenViewShape}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />}
      <SharedPicture stream={share.stream} onPicture={onPicture} onMuted={() => logger.warn('screen-view.muted', {})} />
      {!live && <p role="status">{session ? 'Connecting to the shared screen' : 'Waiting for the shared screen'}</p>}
    </div>
  );
}
