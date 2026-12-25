/** Fakes for the device-trust ports, shared by the use-case tests. */
import { IDeviceKeyStore } from '../../ports/IDeviceKeyStore.mjs';

export class MemoryKeyStore extends IDeviceKeyStore {
  constructor(keys = []) {
    super();
    this.keys = new Map(keys.map((k) => [`${k.deviceId}/${k.keyId}`, k]));
  }

  async list(deviceId = null) { return [...this.keys.values()].filter((k) => deviceId == null || k.deviceId === deviceId); }

  async get(deviceId, keyId) { return this.keys.get(`${deviceId}/${keyId}`) ?? null; }

  async saveAll(keys) { for (const k of keys) this.keys.set(`${k.deviceId}/${k.keyId}`, k); }

  #lost = new Map();

  lost(deviceId) { return this.#lost.get(deviceId) ?? null; }

  async markLost(deviceId, mark) { this.#lost.set(deviceId, mark); }
}

export const fakeClock = (startMs) => {
  let now = startMs;
  return { nowMs: () => now, advance: (ms) => { now += ms; } };
};

export const quietLogger = () => {
  const lines = [];
  const log = (level) => (event, data) => lines.push({ level, event, data });
  return { lines, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
};

export const directory = ({ owners = { phone: 'kc', gametab: 'kid' }, token = 'inbox-token' } = {}) => ({
  ownerOf: (id) => owners[id] ?? null,
  checkToken: (_id, t) => (t === token ? true : 'wrong_token'),
});
