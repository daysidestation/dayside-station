/**
 * Where the last hardware list of each device is kept: `{ devices, holders }`.
 *
 * `devices` is `{ <deviceId>: { receivedAt, readAt?, interfaces } }`, where an interface is `{ state, reason?, items, gone }`:
 * `items` is what the device listed last, `gone` what it listed before. `holders` is `{ <key>: <deviceId> }`: which device
 * listed each piece of equipment last.
 */
export class IHardwareManifestStore {
  /** What is kept of a household, or null when nothing is yet. Throws when it is there and cannot be used. */
  load(_householdId) { throw new Error('IHardwareManifestStore.load must be implemented'); }

  /** Replaces what is kept of a household. Throws when it cannot be written. */
  save(_householdId, _kept) { throw new Error('IHardwareManifestStore.save must be implemented'); }
}
