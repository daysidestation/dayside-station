/** The device with this id: its own, else the id it is worked through (`sourceId`). Null when the house has none. */
export function findDevice(devices, id) {
  if (!id || !devices) return null;
  return devices.find((device) => device?.id === id) ?? devices.find((device) => device?.sourceId === id) ?? null;
}

/** The same as a place to play: one removed from the household is listed only while something is on, and is none. */
export function findPlace(devices, id) {
  const device = findDevice(devices, id);
  return device?.removed ? null : device;
}
