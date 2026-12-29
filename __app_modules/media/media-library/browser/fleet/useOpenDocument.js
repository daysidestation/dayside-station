// The document open on a screen, kept current while mounted: null with none
// open, undefined until its activities have been read (fleet/openDocument.js).
import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import { FleetContext } from './FleetProvider.jsx';

const none = () => () => {};

export function useOpenDocument(deviceId) {
  const store = useContext(FleetContext)?.store;
  useEffect(() => store?.watch?.(deviceId), [store, deviceId]);
  const subscribe = useCallback((fn) => (store?.subscribeDocument ?? none)(deviceId, fn), [store, deviceId]);
  const get = useCallback(() => store?.getDocument?.(deviceId), [store, deviceId]);
  return useSyncExternalStore(subscribe, get, get);
}

export default useOpenDocument;
