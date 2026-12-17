import { loadYaml, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

/** Friction-lockout records per device. A lockout is a courtesy: an unreadable file fails open. */
export class YamlKioskCooldownDatastore {
  #config; #load; #save; #logger;
  constructor({ configService, load = loadYaml, save = saveYamlToPathAtomic, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlKioskCooldownDatastore: configService required');
    this.#config = configService; this.#load = load; this.#save = save; this.#logger = logger;
  }
  path() { return `${this.#config.getHouseholdPath('shutdown')}/kiosk-cooldowns.yml`; }
  async read() {
    try {
      const raw = this.#load(this.path());
      if (raw === null || raw === undefined) return { devices: {} };
      const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
      if (!isObj(raw) || (raw.devices !== undefined && raw.devices !== null && !isObj(raw.devices))) {
        this.#logger.warn?.('shutdown.cooldowns.unreadable', { reason: 'wrong-shape' });
        return { devices: {} };
      }
      const devices = {}; const dropped = [];
      for (const [id, rec] of Object.entries(raw.devices ?? {})) {
        if (isObj(rec)) devices[id] = rec; else dropped.push(id);
      }
      if (dropped.length) this.#logger.warn?.('shutdown.cooldowns.unreadable', { reason: 'non-object-entries', dropped });
      return { devices };
    } catch (error) {
      this.#logger.warn?.('shutdown.cooldowns.unreadable', { reason: 'parse-error', error: error.message });
      return { devices: {} };
    }
  }
  async save(doc) {
    this.#save(this.path(), { schema_version: 1, devices: doc?.devices ?? {} });
  }
}
