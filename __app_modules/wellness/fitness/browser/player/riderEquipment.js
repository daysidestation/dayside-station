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

// A strap can still resolve to its owner after a guest takes it. Only include
// participant aliases alongside an assignment if they identify that guest.
export function riderAliases(participant, assignment, resolvedUser) {
  const ids = [participant?.id, participant?.profileId].filter(Boolean);
  if (!assignment) return [...new Set(ids.length ? ids : [resolvedUser?.id, resolvedUser?.profileId].filter(Boolean))];
  const guest = [assignment.metadata?.profileId || assignment.metadata?.candidateId,
    assignment.occupantId, assignment.occupantSlug].filter(Boolean);
  return [...new Set(guest.some(id => ids.includes(id)) ? [...guest, ...ids] : guest)];
}

// Only combine sensors already admitted by the RPM selector. Keep the first
// visible sensor's position and colour while the session resolves live RPM.
export function combineBikeSensors(devices, equipmentMap, session) {
  const seen = new Set();
  return devices.flatMap(device => {
    const equipment = equipmentMap[String(device.deviceId)];
    if (!Array.isArray(equipment?.cadence) || !bikeReading(device, equipment)) return [device];
    if (seen.has(equipment.id)) return [];
    seen.add(equipment.id);
    const reading = session?.getEquipmentCadence?.(equipment.id);
    return [reading ? { ...device, cadence: reading.rpm } : device];
  });
}

export function bikeReading(device, equipment) {
  if (![device.type, equipment?.type].every(type => !type || ['cadence', 'stationary_bike', 'bike'].includes(type))) return null;
  return {
    kind: 'bike',
    equipmentId: equipment?.id || String(device.deviceId),
    name: equipment?.name || String(device.deviceId),
    snapshot: device,
  };
}

// Snapshot the current picker/selector result once for grouping and controls.
// A null session pick is authoritative, even if a sensor still has a user ID.
export function equipmentClaims(readings, session) {
  const claims = new Map();
  for (const { kind, equipmentId } of readings) {
    const claim = kind !== 'bike' && session?.getEquipmentUser
      ? session.getEquipmentUser(equipmentId)
      : session?.getEquipmentRider?.(equipmentId);
    claims.set(equipmentId, claim || null);
  }
  return claims;
}
