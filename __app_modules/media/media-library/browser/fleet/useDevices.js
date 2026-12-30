import { useCallback, useMemo } from 'react';
import { useDeviceConfig } from '@/lib/hooks/useDeviceConfig.js';

function filterPlaybackSurfaces(rawDevices) {
  if (!rawDevices || typeof rawDevices !== 'object') return [];
  return Object.entries(rawDevices)
    .filter(([, cfg]) => cfg && (cfg.content_control || cfg.fleet === true))
    .map(([id, cfg]) => ({ id, ...cfg }));
}

// A list this page may no longer read goes; one that could not be read again stays.
const accessLost = (error) => [401, 403].includes(error?.status);

export function useDevices() {
  const { devices: roster, loading: reading, hasResult, error, refresh } = useDeviceConfig({
    retryTransient: false,
    clearDataOnError: accessLost,
  });
  // Re-reading a list it already has is not loading: the rows stay as they are.
  const loading = reading && !hasResult;
  const devices = useMemo(() => filterPlaybackSurfaces(roster), [roster]);
  // Socket recovery and visibility callbacks also call this without awaiting it.
  const refreshDevices = useCallback(async () => {
    try { await refresh(); } catch { /* The resource publishes the read error. */ }
  }, [refresh]);
  return { devices, loading, error: hasResult ? null : error, refreshFailed: hasResult && !!error, refresh: refreshDevices };
}

export default useDevices;
