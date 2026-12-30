/** The device with this id: its own, else the id it is worked through (`sourceId`). Null when the house has none. */
export function findDevice(devices, id) {
  if (!id || !devices) return null;
  return devices.find((device) => device?.id === id) ?? devices.find((device) => device?.sourceId === id) ?? null;
}
