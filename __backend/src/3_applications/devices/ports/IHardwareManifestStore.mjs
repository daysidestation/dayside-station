/**
 * Where the last hardware list of each device is kept: `{ <deviceId>: { receivedAt, readAt?, interfaces } }`, where an
 * interface is `{ state, reason?, items, gone }`. `items` is what the device listed last, `gone` what it listed before.
 */
export class IHardwareManifestStore {
  /** The devices of a household, or null when none are kept yet. Throws when they are there and cannot be used. */
  load(_householdId) { throw new Error('IHardwareManifestStore.load must be implemented'); }

  /** Replaces the devices of a household. Throws when they cannot be written. */
  save(_householdId, _devices) { throw new Error('IHardwareManifestStore.save must be implemented'); }
}
