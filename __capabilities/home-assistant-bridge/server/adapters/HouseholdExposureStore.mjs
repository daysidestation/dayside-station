/**
 * HouseholdExposureStore: the household app config `home-assistant-bridge`.
 * Reads fresh through the config service and writes to the path the same
 * registry resolves, so an Admin edit is read back by the next load. Writes
 * store the normalized config without derived unique ids.
 *
 * Load is tolerant: an entry the file cannot supply (a hand edit gone wrong)
 * is skipped, logged as a warning and listed in `invalid`, so the other
 * entries keep working and Admin can still open and repair the file. Save is
 * strict: a bad entry is a 400 and nothing is written.
 *
 * @module home-assistant-bridge/adapters/HouseholdExposureStore
 */
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { normalizeExposure, readExposure } from '../domain/Exposure.mjs';

const APP = 'home-assistant-bridge';
const strip = ({ uniqueId, ...rest }) => rest;

export class HouseholdExposureStore {
  #config; #logger;
  constructor({ configService, logger = null }) { this.#config = configService; this.#logger = logger; }
  /** @returns {Promise<{gates: object[], triggers: object[], invalid: Array<{index: number|null, kind: string, field: string, reason: string}>}>} */
  async load(householdId) {
    const exposure = readExposure(this.#config.reloadHouseholdAppConfig(householdId, APP));
    if (exposure.invalid.length) {
      this.#logger?.warn?.('home-assistant-bridge.exposure.invalid_entries', { householdId, invalid: exposure.invalid });
    }
    return exposure;
  }
  async save(householdId, raw) {
    const normalized = normalizeExposure(raw); // throws 400 on bad input before writing
    const file = this.#config.getHouseholdAppConfigPath(householdId, APP);
    if (!file) throw Object.assign(new Error('Household has no config path for home-assistant-bridge'), { status: 500 });
    saveYamlToPathAtomic(file, { gates: normalized.gates.map(strip), triggers: normalized.triggers.map(strip) });
    return normalized;
  }
}
export default HouseholdExposureStore;
