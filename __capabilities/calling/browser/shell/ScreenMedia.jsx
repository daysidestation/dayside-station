import { useEffect, useState } from 'react';
import { useDeviceConfig } from '../../../../frontend/src/lib/hooks/useDeviceConfig.js';
import { CAMERA_LATE_MS, useEchoReference, useScreenMedia } from '../useScreenMedia.js';

const PROBLEMS = [
  null, 'The camera did not open, so they cannot see you.', 'The microphone did not open, so they cannot hear you.',
  'The camera and microphone did not open, so they cannot see or hear you.',
];

/** The screen's camera and microphone. Mount it only once someone has answered: it opens both. */
export function ScreenMedia({ settingsOf, remoteStream, onMedia, logger }) {
  const { devices, loading, hasResult } = useDeviceConfig({ retryTransient: false, clearDataOnError: true });
  const { videoRef, mergedStream, bridge, bridgeActive, cameraError } = useScreenMedia(loading && !hasResult ? undefined : devices[settingsOf]?.input || null);
  useEchoReference({ remoteStream, bridge, active: bridgeActive, logger });
  const failed = Boolean(cameraError), heard = Boolean(mergedStream?.getAudioTracks().length);
  const [deaf, setDeaf] = useState(false);
  useEffect(() => {
    setDeaf(false);
    if (heard) return undefined;
    const timer = setTimeout(() => { logger.warn('call-shell.microphone-missing', {}); setDeaf(true); }, CAMERA_LATE_MS);
    return () => clearTimeout(timer);
  }, [heard, logger]);
  useEffect(() => {
    if (failed) logger.warn('call-shell.media-failed', { reason: cameraError.message });
    onMedia({ stream: mergedStream, problem: PROBLEMS[Number(failed) + 2 * Number(deaf)] });
  }, [cameraError, deaf, failed, logger, mergedStream, onMedia]);
  return <video ref={videoRef} hidden muted playsInline />;
}
