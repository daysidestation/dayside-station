// Which device the bar at the bottom speaks for. The bar tells a listener what a device came to; a line on the
// page about the same device then only shows it, or each change would be heard twice.
import { useEffect, useSyncExternalStore } from 'react';

let device = null;
const listeners = new Set();
const set = (next) => {
  if (device === next) return;
  device = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

/** The bar, while it shows `deviceId`. */
export function useSpeaksFor(deviceId) {
  useEffect(() => { set(deviceId); return () => set(null); }, [deviceId]);
}

/** The device the bar speaks for now, or null. */
export const useSpokenFor = () => useSyncExternalStore(subscribe, () => device);

/** The role of a page's own line about `deviceId`: a status, unless the bar already says it. */
export function useLineRole(deviceId) {
  const spokenFor = useSpokenFor();
  return deviceId && spokenFor === deviceId ? undefined : 'status';
}
