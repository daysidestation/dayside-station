/**
 * HouseholdExposureStore: the household app config `home-assistant-bridge`.
 * Reads fresh through the config service and writes to the path the same
 * registry resolves, so an Admin edit is read back by the next load. Writes
 * store the normalized config without derived unique ids.
 *
 * @module home-assistant-bridge/adapters/HouseholdExposureStore
 */
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { normalizeExposure } from '../domain/Exposure.mjs';

const APP = 'home-assistant-bridge';
const strip = ({ uniqueId, ...rest }) => rest;

export class HouseholdExposureStore {
  #config;
  constructor({ configService }) { this.#config = configService; }
  async load(householdId) { return normalizeExposure(this.#config.reloadHouseholdAppConfig(householdId, APP)); }
  async save(householdId, raw) {
    const normalized = normalizeExposure(raw); // throws 400 on bad input before writing
    const file = this.#config.getHouseholdAppConfigPath(householdId, APP);
    if (!file) throw Object.assign(new Error('Household has no config path for home-assistant-bridge'), { status: 500 });
    saveYamlToPathAtomic(file, { gates: normalized.gates.map(strip), triggers: normalized.triggers.map(strip) });
    return normalized;
  }
}
export default HouseholdExposureStore;
