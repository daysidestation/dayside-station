import { useContext } from 'react';
import { FleetContext } from './FleetProvider.jsx';
import { findDevice } from './findDevice.js';
import { screenIdFor } from '../house/houseApi.js';

/** Whether the house has said what devices it has, and this is none of them. A list not read, or read badly, says nothing. */
export function useDeviceMissing(deviceId) {
  const fleet = useContext(FleetContext);
  if (!fleet?.devices?.length || fleet.loading || fleet.error || fleet.unread?.list || !fleet.statesSettled || !fleet.registry?.loaded) return false;
  return !findDevice(fleet.devices, deviceId) && !fleet.store.getEntry(deviceId) && !fleet.registry.byId.has(screenIdFor(deviceId));
}
