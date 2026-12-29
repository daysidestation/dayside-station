import { useCallback, useContext, useSyncExternalStore } from 'react';
import { FleetContext } from '../../fleet/FleetProvider.jsx';

const ON = new Set(['playing', 'paused', 'buffering', 'loading', 'stalled']);
const NONE = new Map();
const nothing = () => () => {};

/** What a screen has on now, or null. */
export const itemOn = (entries, deviceId) => {
  const { snapshot, offline } = entries?.get(deviceId) ?? {};
  return !offline && ON.has(snapshot?.state) ? snapshot.currentItem ?? null : null;
};

/** Every screen's latest report, by device id. */
export function useScreenReports() {
  const store = useContext(FleetContext)?.store;
  const subscribe = useCallback(notify => store?.subscribeAll?.(notify) ?? nothing(), [store]);
  const get = useCallback(() => store?.getAll?.() ?? NONE, [store]);
  return useSyncExternalStore(subscribe, get, get);
}
