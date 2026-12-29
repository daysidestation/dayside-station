import { useMemo } from 'react';
import { useDeviceConfig } from '../../../../frontend/src/lib/hooks/useDeviceConfig.js';
import { apiResourceReadToken, nextApiResourceEvent } from '../../../../frontend/src/lib/hooks/useApiResource.js';
import { resolveStationConfig } from '../../portable/stationConfig.mjs';

export function useStationConfig(kind, deviceId, instance) {
  // The fleet URL stays the same between rooms. Ignore retained data from a
  // previous identity even during the render before the new effect runs.
  const after = useMemo(() => nextApiResourceEvent(), [kind, deviceId, instance?.screen]);
  const { data, stationSettings } = useDeviceConfig({
    deps: [after], dedupe: false, clearDataOnError: true,
  }, kind, deviceId);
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
