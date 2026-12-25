/**
 * YamlDeviceKeyStore: IDeviceKeyStore as one household YAML file,
 * `{devices: {<deviceId>: {keys: {<keyId>: {...}}, lost?: {at, by}}}}`.
 *
 * Read with `loadYaml` (absent is empty; unreadable or corrupt throws, never
 * "empty") and written with `saveYamlToPathAtomic`, so readers see the old file
 * or the new one. Every call reads the file again, so a key the CLI confirms is
 * seen by the next proof. The path comes from the household data service.
 *
 * @module device-trust/adapters/YamlDeviceKeyStore
 */
import { loadYaml, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IDeviceKeyStore } from '../application/ports/IDeviceKeyStore.mjs';
import { DeviceKey } from '../domain/DeviceKey.mjs';

function toRecord(key) {
  return {
    purpose: key.purpose,
    status: key.status,
    publicKeySpki: key.publicKeySpki,
    attestation: { ...key.attestation },
    enrolledAt: key.enrolledAt,
    confirmedAt: key.confirmedAt,
    confirmedBy: key.confirmedBy,
    revokedAt: key.revokedAt,
    revokedBy: key.revokedBy,
    revokedReason: key.revokedReason,
  };
}

export class YamlDeviceKeyStore extends IDeviceKeyStore {
  #basePath;

  /** @param {{basePath: () => string}} deps - the file's path without extension */
  constructor({ basePath }) {
    super();
    if (typeof basePath !== 'function') throw new TypeError('YamlDeviceKeyStore requires basePath');
    this.#basePath = basePath;
  }

  #read() {
    const document = loadYaml(this.#basePath());
    if (document == null) return { devices: {} };
    if (typeof document !== 'object' || Array.isArray(document)) throw new Error('Device key store is not a mapping');
    const devices = document.devices && typeof document.devices === 'object' ? document.devices : {};
    return { ...document, devices };
  }

  #keysOf(document, deviceId) {
    const keys = document.devices[deviceId]?.keys ?? {};
    return Object.entries(keys).map(([keyId, record]) => new DeviceKey({ ...record, deviceId, keyId }));
  }

  async list(deviceId = null) {
    const document = this.#read();
    const ids = deviceId == null ? Object.keys(document.devices) : [deviceId];
    return ids.flatMap((id) => this.#keysOf(document, id));
  }

  async get(deviceId, keyId) {
    const record = this.#read().devices[deviceId]?.keys?.[keyId];
    return record ? new DeviceKey({ ...record, deviceId, keyId }) : null;
  }

  async saveAll(keys) {
    if (!keys.length) return;
    const document = this.#read();
    const devices = { ...document.devices };
    for (const key of keys) {
      const entry = devices[key.deviceId] ?? {};
      devices[key.deviceId] = { ...entry, keys: { ...(entry.keys ?? {}), [key.keyId]: toRecord(key) } };
    }
    saveYamlToPathAtomic(`${this.#basePath()}.yml`, { ...document, devices });
  }

  lost(deviceId) {
    const { devices } = this.#read();
    return (Object.hasOwn(devices, deviceId) && devices[deviceId]?.lost) || null;
  }

  async markLost(deviceId, mark) {
    const document = this.#read();
    const { lost: _before, ...entry } = document.devices[deviceId] ?? {};
    const devices = { ...document.devices, [deviceId]: mark ? { ...entry, lost: mark } : entry };
    saveYamlToPathAtomic(`${this.#basePath()}.yml`, { ...document, devices });
  }
}

export default YamlDeviceKeyStore;
