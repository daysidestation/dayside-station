// What is on in the house now (houseNow.js), read live. The Devices page, the header's house indicator and the mark on
// the phone's Devices button all take it from here.
import { useCallback, useSyncExternalStore } from 'react';
import { canonicalFleetEntries } from './browserLiveness.js';
import { houseNow } from './houseNow.js';
import { useFleetContext } from './useFleetContext.js';

export function useFleetSummary() {
  const { store, devices, activities, registry, entries, connection, statesKnown } = useFleetContext();
  const subscribe = useCallback((cb) => store.subscribeAll(cb), [store]);
  const get = useCallback(() => store.getAll(), [store]);
  const bySource = useSyncExternalStore(subscribe, get, get);
  const byDevice = entries ?? canonicalFleetEntries(bySource, registry?.byId);
  // The source a device is worked through, where the list names one: its cards and commands use the same.
  const entryOf = ({ id, sourceId }) => {
    const entry = byDevice.get(id) ?? null;
    return sourceId && entry?.sourceId !== sourceId ? bySource.get(sourceId) ?? entry : entry;
  };
  return { ...houseNow(devices, { entryOf, activities, connection, asked: statesKnown !== false }), entryOf };
}

export default useFleetSummary;
