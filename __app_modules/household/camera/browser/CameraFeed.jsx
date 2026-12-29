import { useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';
// frontend/src/modules/CameraFeed/CameraFeed.jsx
import { useState, useCallback } from 'react';
import { CameraView } from "./CameraRenderer.jsx";
import CameraViewport from "./CameraViewport.jsx";
import useDetections from "./useDetections.js";

/**
 * Camera card for HomeApp — interactive CameraRenderer + fullscreen viewport.
 * The fullscreen button is rendered externally via renderFullscreenButton().
 */
export default function CameraFeed({ cameraId, onError, renderHeader }) {
  const [viewportOpen, setViewportOpen] = useState(false);
  useDeviceActivity(cameraId ? {schema:'camera.live',focused:viewportOpen,
    payload:{feedId:String(cameraId),...(viewportOpen && {returnCondition:'dismissed'})},
    ...(viewportOpen && {controls:[{id:'close',label:'Close',run:() => setViewportOpen(false)}]})} : null);
  const detections = useDetections(cameraId);
  const openViewport = useCallback((event) => {
    event?.currentTarget?.focus({ preventScroll: true });
    setViewportOpen(true);
  }, []);

  return (
    <>
      {renderHeader?.(openViewport)}
      <CameraView
        detections={detections}
        cameraId={cameraId}
        crop
        interactive
        onError={onError}
      />
      {viewportOpen && (
        <CameraViewport
          cameraId={cameraId}
          mode="live"
          detections={detections}
          onClose={() => setViewportOpen(false)}
        />
      )}
    </>
  );
}
