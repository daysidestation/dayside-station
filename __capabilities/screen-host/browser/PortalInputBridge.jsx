import { usePortalVolumeKeys } from './usePortalVolumeKeys.js';
import { usePortalHidKeyboard } from './usePortalHidKeyboard.js';

/**
 * Renderless bridge from the Portal panel's physical input (volume buttons and
 * the bonded Bluetooth keyboard) into the page, through the Dayside Station Android
 * app's `window.daylight.portal` API.
 *
 * Must be mounted INSIDE ScreenVolumeProvider — it consumes ScreenVolumeContext.
 * Safe on every screen: both hooks stay inert outside the Portal's Dayside Station shell.
 */
export function PortalInputBridge() {
  usePortalVolumeKeys();
  usePortalHidKeyboard();
  return null;
}

export default PortalInputBridge;
