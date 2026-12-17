import { loadYaml, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

/** Friction-lockout records per device. A lockout is a courtesy: an unreadable file fails open. */
export class YamlKioskCooldownDatastore {
  #config; #load; #save; #logger; #lastWarned = null;
  constructor({ configService, load = loadYaml, save = saveYamlToPathAtomic, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlKioskCooldownDatastore: configService required');
    this.#config = configService; this.#load = load; this.#save = save; this.#logger = logger;
  }
  path() { return `${this.#config.getHouseholdPath('shutdown')}/kiosk-cooldowns.yml`; }
  // One warning per distinct problem: read() runs about once a second.
  #warnOnce(data) {
    const fingerprint = JSON.stringify(data);
    if (fingerprint === this.#lastWarned) return;
    this.#lastWarned = fingerprint;
    this.#logger.warn?.('shutdown.cooldowns.unreadable', data);
  }
  async read() {
    try {
      const raw = this.#load(this.path());
      if (raw === null || raw === undefined) { this.#lastWarned = null; return { devices: {} }; }
      const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
      if (!isObj(raw) || (raw.devices !== undefined && raw.devices !== null && !isObj(raw.devices))) {
        this.#warnOnce({ reason: 'wrong-shape' });
        return { devices: {} };
      }
      const devices = {}; const dropped = [];
      for (const [id, rec] of Object.entries(raw.devices ?? {})) {
        if (isObj(rec)) devices[id] = rec; else dropped.push(id);
      }
      if (dropped.length) this.#warnOnce({ reason: 'non-object-entries', dropped }); else this.#lastWarned = null;
      return { devices };
    } catch (error) {
      this.#warnOnce({ reason: 'parse-error', error: error.message });
      return { devices: {} };
    }
  }
  async save(doc) {
    this.#save(this.path(), { schema_version: 1, devices: doc?.devices ?? {} });
  }
}
