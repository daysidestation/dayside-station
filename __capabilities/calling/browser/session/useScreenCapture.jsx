import { useEffect, useState } from 'react';
import { useDeviceConfig } from '../../../../frontend/src/lib/hooks/useDeviceConfig.js';
import { CAMERA_LATE_MS, useEchoReference, useScreenMedia } from '../useScreenMedia.js';

const PROBLEMS = [
  null, 'The camera did not open, so they cannot see you.', 'The microphone did not open, so they cannot hear you.',
  'The camera and microphone did not open, so they cannot see or hear you.',
];

/** The screen's own camera and microphone, as its device file says. It opens both. */
export function useScreenCapture({ settingsOf, remoteStream, logger }) {
  const { devices, loading, hasResult } = useDeviceConfig({ retryTransient: false, clearDataOnError: true });
  const { videoRef, mergedStream, bridge, bridgeActive, cameraError } = useScreenMedia(loading && !hasResult ? undefined : devices[settingsOf]?.input || null);
  useEchoReference({ remoteStream, bridge, active: bridgeActive, logger });
  const failed = Boolean(cameraError);
  const voice = mergedStream?.getAudioTracks()[0] ?? null, heard = Boolean(voice);
  const [deaf, setDeaf] = useState(false);
  useEffect(() => {
    setDeaf(false);
    if (heard) return undefined;
    const timer = setTimeout(() => { logger.warn('call-session.microphone-missing', {}); setDeaf(true); }, CAMERA_LATE_MS);
    return () => clearTimeout(timer);
  }, [heard, logger]);
  useEffect(() => { if (failed) logger.warn('call-session.media-failed', { reason: cameraError.message }); }, [cameraError, failed, logger]);
  return { voice, camera: mergedStream?.getVideoTracks()[0] ?? null, problem: PROBLEMS[Number(failed) + 2 * Number(deaf)],
    element: <video ref={videoRef} hidden muted playsInline /> };
}
