import { loadYamlSafe, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

/**
 * The TV volume holds a Home Line call has open, on disk, so a backend restart
 * mid-call can still put the pre-call level back (CallVolumeHold). One small
 * YAML file per household: `homeline/volume-holds.yml`, keyed by device.
 *
 * Synchronous on purpose: it is a few lines, written at call start, at most
 * once a minute during the call (lastAliveAt) and at the confirmed restore, and the boot read must finish before any call
 * can start.
 */
export class YamlCallVolumeHoldStore {
  #basePath;
  constructor({ configService, householdId = null } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlCallVolumeHoldStore: configService required');
    this.#basePath = configService.getHouseholdPath('homeline/volume-holds', householdId);
  }

  #read() {
    const raw = loadYamlSafe(this.#basePath);
    return raw?.holds && typeof raw.holds === 'object' ? { ...raw.holds } : {};
  }

  #write(holds) {
    saveYamlToPathAtomic(`${this.#basePath}.yml`, { schema_version: 1, holds }, { durable: true });
  }

  /** @returns {Array<{deviceId:string, preCallVolume:number|null, callId:string, heldAt:number, lastAliveAt?:number}>} */
  list() {
    return Object.entries(this.#read()).map(([deviceId, entry]) => ({ deviceId,
      preCallVolume: entry?.preCallVolume ?? null, callId: entry?.callId ?? null, heldAt: entry?.heldAt ?? null,
      ...(entry?.lastAliveAt !== undefined && { lastAliveAt: entry.lastAliveAt }) }));
  }

  put({ deviceId, preCallVolume, callId, heldAt, lastAliveAt }) {
    const holds = this.#read();
    holds[deviceId] = { preCallVolume: preCallVolume ?? null, callId, heldAt,
      ...(lastAliveAt !== undefined && { lastAliveAt }) };
    this.#write(holds);
  }

  /** Removes the device's record only if it still belongs to this call. */
  remove({ deviceId, callId }) {
    const holds = this.#read();
    if (holds[deviceId]?.callId !== callId) return;
    delete holds[deviceId];
    this.#write(holds);
  }
}

export default YamlCallVolumeHoldStore;
