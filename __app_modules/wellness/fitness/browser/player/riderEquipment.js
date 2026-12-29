/**
 * Group visible bike, mat and ball readings by heart-rate device.
 * Callers supply stable participant/profile IDs and the current session lookup.
 */
export function groupRiderEquipment(riders, readings, getRider) {
  const byDevice = new Map();
  const standalone = [];

  for (const reading of readings) {
    const claim = getRider(reading.equipmentId);
    const rider = claim && riders.find(({ ids }) => ids.includes(claim));
    if (!rider) {
      standalone.push(reading);
      continue;
    }

    const { deviceId } = rider;
    if (!byDevice.has(deviceId)) byDevice.set(deviceId, []);
    byDevice.get(deviceId).push(reading);
  }

  return { byDevice, standalone };
}
