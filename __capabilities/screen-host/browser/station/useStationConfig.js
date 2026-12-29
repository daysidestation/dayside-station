import { useMemo } from 'react';
import { useVisibleRefresh } from '../../../../frontend/src/lib/hooks/useVisibleRefresh.js';
import { useDeviceConfig } from '../../../../frontend/src/lib/hooks/useDeviceConfig.js';
import { apiResourceReadToken, nextApiResourceEvent } from '../../../../frontend/src/lib/hooks/useApiResource.js';
import { resolveStationConfig } from '../../portable/stationConfig.mjs';

export function useStationConfig(kind, deviceId, instance) {
  // The fleet URL stays the same between rooms. Ignore retained data from a
  // previous identity even during the render before the new effect runs.
  const after = useMemo(() => nextApiResourceEvent(), [kind, deviceId, instance?.screen]);
  const { data, stationSettings, poll } = useDeviceConfig({
    deps: [after], dedupe: false, clearDataOnError: false,
  }, kind, deviceId);
  // Retain a known device's limits through outages. The token above isolates
  // earlier identities even when the transport retains a previous response.
  useVisibleRefresh({ intervalMs: 30000, reload: poll, active: Boolean(poll) });
  return useMemo(() => {
    const settings = apiResourceReadToken(data) > after ? stationSettings : {};
    const legacy = {};
    for (const key of ['input', 'resolution', 'audio', 'diagnostics', 'controls']) {
      if (instance?.[key] !== undefined) legacy[key] = instance[key];
    }
    const result = resolveStationConfig({ ...settings, legacy, instance: instance?.station });
    if (settings.issues) result.issues.unshift(...settings.issues);
    return result;
  }, [after, data, stationSettings, instance]);
}
