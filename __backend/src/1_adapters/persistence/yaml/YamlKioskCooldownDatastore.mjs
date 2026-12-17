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
      const devices = raw && typeof raw === 'object' && raw.devices && typeof raw.devices === 'object' && !Array.isArray(raw.devices) ? raw.devices : {};
      return { devices: { ...devices } };
    } catch (error) {
      this.#logger.warn?.('shutdown.cooldowns.unreadable', { error: error.message });
      return { devices: {} };
    }
  }
  async save(doc) {
    this.#save(this.path(), { schema_version: 1, devices: doc?.devices ?? {} });
  }
}
