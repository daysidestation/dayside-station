import React, { createContext, useContext, useMemo } from 'react';
import { useActivityPublisher } from '../publishers/activityStore.js';
import { createRegistrySessionSource, getPlayerSessionRegistry } from '../../../playback/browser/sessions.mjs';
import { useDeviceSnapshot } from '../../../../frontend/src/lib/deviceActivity/useDeviceSnapshot.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

const Activity = createContext(null);
export const useStationActivity = () => useContext(Activity);

export function useRegistrySource(deviceId) {
  return useMemo(() => {
    if (!deviceId) return null;
    try {
      return createRegistrySessionSource({ registry: getPlayerSessionRegistry(), ownerId: deviceId });
    } catch (error) {
      getLogger().warn('source-create-failed', { deviceId, error: String(error?.message ?? error) });
      return null;
    }
  }, [deviceId]);
}

export function StationActivity({ ownerId, enabled, source, local, children }) {
  const parent = useStationActivity();
  const id = enabled === true && typeof ownerId === 'string'
    && /^(?:browser:|ephemeral:)?[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(ownerId) ? ownerId : null;
  const registry = useRegistrySource(!parent && source === undefined ? id : null);
  const selected = source === undefined ? registry : source;
  useActivityPublisher(parent ? null : id, selected, local, true);
  const value = useMemo(() => ({ id, source: selected }), [id, selected]);
  return <Activity.Provider value={parent ?? value}>{children}</Activity.Provider>;
}

export function useStationSnapshot() {
  const owner = useStationActivity();
  return useDeviceSnapshot(owner?.id);
}
