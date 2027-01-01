import { Skeleton } from '#frontend/lib/ui/Skeleton.jsx';
import { useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';
// frontend/src/modules/CameraFeed/CameraOverlay.jsx
/**
 * CameraOverlay — screen overlay wrapper for CameraRenderer.
 *
 * Designed for the screen framework overlay system (kiosk/signage).
 * Fetches the camera list, renders a non-interactive CameraRenderer
 * for the first available camera.
 */
import { useState, useEffect, useMemo } from 'react';
import { getChildLogger } from "../../../../frontend/src/lib/logging/singleton.js";
import CameraRenderer from "./CameraRenderer.jsx";

/** The picture's own frame, empty: the same one the camera shows until its first still arrives. */
export function CameraShape() {
  return <div className="camera-renderer camera-renderer--crop" aria-hidden="true">
    <div className="camera-renderer__skeleton"><Skeleton height="100%" radius="0" /></div>
  </div>;
}

export default function CameraOverlay({ dismiss, crop = true, cameraId: propCameraId, activityId, deadline, returnContentId, returnCondition = 'dismissed' }) {
  const logger = useMemo(() => getChildLogger({ component: 'CameraOverlay' }), []);
  const [camera, setCamera] = useState(propCameraId ? { id: propCameraId } : null);
  const [error, setError] = useState(null);
  useDeviceActivity(camera?.id && !error ? {id:activityId,schema:'camera.live', focused:true,returnContentId,
    payload:{feedId:String(camera.id),returnCondition,...(Number.isSafeInteger(deadline) && {deadline})},
    ...(dismiss && {controls:[{id:'close',label:'Close',run:() => { dismiss(); }}]})} : null);

  useEffect(() => {
    // If cameraId was passed as prop, skip fetch
    if (propCameraId) {
      logger.info('cameraOverlay.direct', { cameraId: propCameraId });
      return;
    }

    fetch('/api/v1/camera')
      .then(r => r.json())
      .then(data => {
        const cameras = data.cameras || [];
        if (cameras.length === 0) {
          setError('No cameras available');
          logger.warn('cameraOverlay.noCameras');
          return;
        }
        setCamera(cameras[0]);
        logger.info('cameraOverlay.loaded', { cameraId: cameras[0].id });
      })
      .catch(err => {
        setError('Failed to load cameras');
        logger.error('cameraOverlay.fetchError', { error: err.message });
      });
  }, [logger, propCameraId]);

  if (error) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#666' }}>
        {error}
      </div>
    );
  }

  if (!camera) return <CameraShape />;

  return <CameraRenderer cameraId={camera.id} crop={crop} />;
}
