import { IPushDeviceRegistry } from '#apps/notification/ports/IPushDeviceRegistry.mjs';
import { helloFreshMs, normalizeHelloEverySec } from '#domains/notification/services/PushRoute.mjs';

/**
 * The app devices connected to this process, keyed by deviceId. In memory on
 * purpose: a connection does not survive a restart, so neither does its record.
 */
export class InMemoryPushDeviceRegistry extends IPushDeviceRegistry {
  #byDevice = new Map();

  recordHello({ username, deviceId, connectionId, atMs, helloEverySec, caps = null, economy = false }) {
    const every = normalizeHelloEverySec(helloEverySec);
    const saving = economy === true;
    this.#byDevice.set(deviceId, {
      username, deviceId, connectionId, lastSeenMs: atMs,
      helloEverySec: every, freshMs: helloFreshMs(every, { economy: saving }),
      caps: caps && typeof caps === 'object' ? { ...caps } : null,
      economy: saving,
    });
  }

  forget(connectionId) {
    for (const [deviceId, device] of this.#byDevice) {
      if (device.connectionId === connectionId) this.#byDevice.delete(deviceId);
    }
  }

  forgetDevice(deviceId) {
    this.#byDevice.delete(deviceId);
  }

  devicesFor(username) {
    return [...this.#byDevice.values()]
      .filter(d => d.username === username)
      .sort((a, b) => b.lastSeenMs - a.lastSeenMs)
      .map(({ username: _u, ...d }) => ({ ...d, caps: d.caps ? { ...d.caps } : null }));
  }

  currentFor(username) {
    return this.devicesFor(username)[0] || null;
  }
}
