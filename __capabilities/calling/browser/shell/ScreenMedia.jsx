import { useEffect } from 'react';
import { useDeviceConfig } from '../../../../frontend/src/lib/hooks/useDeviceConfig.js';
import { useEchoReference, useScreenMedia } from '../useScreenMedia.js';

/** The screen's camera and microphone. Mount it only once someone has answered: it opens both. */
export function ScreenMedia({ settingsOf, remoteStream, onMedia, logger }) {
  const { devices, loading, hasResult } = useDeviceConfig({ retryTransient: false, clearDataOnError: true });
  const { videoRef, mergedStream, bridge, bridgeActive, cameraError } = useScreenMedia(loading && !hasResult ? undefined : devices[settingsOf]?.input || null);
  useEchoReference({ remoteStream, bridge, active: bridgeActive, logger });
  const failed = Boolean(cameraError);
  useEffect(() => {
    if (failed) logger.warn('call-shell.media-failed', { reason: cameraError.message });
    onMedia({ stream: mergedStream, problem: failed ? 'The camera did not open, so they cannot see you.' : null });
  }, [cameraError, failed, logger, mergedStream, onMedia]);
  return <video ref={videoRef} hidden muted playsInline />;
}
