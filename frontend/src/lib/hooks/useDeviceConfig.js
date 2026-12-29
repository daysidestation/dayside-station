import { useMemo } from 'react';
import { useApiResource } from './useApiResource.js';
import { stationSettingsFor } from '../../../../__capabilities/screen-host/portable/stationConfig.mjs';

const EMPTY_DEVICES = Object.freeze({});

export function useDeviceConfig(options, stationKind, deviceId) {
  const resource = useApiResource('api/v1/device/config', options);
  const directory = resource.data?.devices ?? resource.data;
  const devices = directory && typeof directory === 'object' && !Array.isArray(directory) ? directory : EMPTY_DEVICES;
  const stationSettings = useMemo(() => stationSettingsFor(resource.data, devices, stationKind, deviceId),
    [resource.data, devices, stationKind, deviceId]);
  return { ...resource, devices, stationSettings };
}
