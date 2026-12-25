/**
 * Port: which devices running the DaysideStation Android app can take a push for
 * a user right now, and when each last said hello. Keyed by device: one user may
 * hold the phone and the game tablet at once.
 *
 * A device record: {deviceId, connectionId, lastSeenMs, helloEverySec, freshMs,
 * caps, economy}. `freshMs` is how long the device stays fresh after its last
 * hello (2.5 × helloEverySec, at most 900 s; at most 2250 s while the device says
 * `economy`, its 15 min hello while saving battery).
 */
export class IPushDeviceRegistry {
  /** @param {{username:string, deviceId:string, connectionId:string, atMs:number, helloEverySec?:number, caps?:Object, economy?:boolean}} hello */
  recordHello(hello) { throw new Error('IPushDeviceRegistry.recordHello must be implemented'); }
  /** @param {string} connectionId */
  forget(connectionId) { throw new Error('IPushDeviceRegistry.forget must be implemented'); }
  /** Drop a device whichever connection it is on (it was marked lost). */
  forgetDevice(deviceId) { throw new Error('IPushDeviceRegistry.forgetDevice must be implemented'); }
  /** The user's device that said hello last, or null. */
  currentFor(username) { throw new Error('IPushDeviceRegistry.currentFor must be implemented'); }
  /** Every connected device of the user, newest hello first. */
  devicesFor(username) { throw new Error('IPushDeviceRegistry.devicesFor must be implemented'); }
}
