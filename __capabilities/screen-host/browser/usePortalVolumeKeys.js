import { inDaysideShell } from '../../../frontend/src/lib/daysideKiosk.js';
import { useEffect, useRef } from 'react';
import { useScreenVolume } from '../../../frontend/src/lib/volume/ScreenVolumeContext.js';

/**
 * Bridges the Portal panel's physical volume buttons into the SPA.
 *
 * The Dayside Station Android app consumes VOLUME_UP / VOLUME_DOWN natively and hands
 * them to the page through `window.dayside.portal.subscribeVolume`. This hook
 * turns each press into a ScreenVolumeContext step() call. Only the press
 * (`action: 'down'`) counts; the release is ignored so one press is one step.
 *
 * Inert anywhere but the Portal's Dayside Station shell.
 */
export function usePortalVolumeKeys() {
  const { step, stepSize } = useScreenVolume();

  // Keep the latest handlers in a ref so a volume change never re-subscribes.
  const handlersRef = useRef({ step, stepSize });
  handlersRef.current = { step, stepSize };

  useEffect(() => {
    if (typeof window === 'undefined' || !inDaysideShell()) return undefined;
    if (window.dayside?.deviceId !== 'portal') return undefined;
    return window.dayside.portal?.subscribeVolume(({ code, action }) => {
      if (action !== 'down') return;
      const { step: doStep, stepSize: size } = handlersRef.current;
      if (code === 'VolumeUp') doStep(size || 0.05);
      if (code === 'VolumeDown') doStep(-(size || 0.05));
    });
  }, []);
}

export default usePortalVolumeKeys;
