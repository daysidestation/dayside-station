/**
 * DeviceMixAccess — the one way the use cases read and change a Device Mix.
 *
 * Every read-modify-write on a device runs in that device's own queue, so a
 * step from the phone, a key press on the screen and the screen's boot-time
 * declaration never lose each other's writes (two concurrent steps both
 * apply). Different devices do not wait on each other.
 *
 * An id that settings do not know (not in devices.yml, `browser:<token>`,
 * `../x`) is answered `DEVICE_NOT_FOUND` before the repository is touched,
 * so no state file is ever created for it (planning ruling 11).
 *
 * A known device has a mix only when its config has a `mix:` block or a
 * running app has declared a surface on it (final-review ruling C1). Any
 * other device (a speaker, a phone, a scanner) answers `NO_MIX` and nothing
 * is written; only a surface declaration may create its mix.
 */
import { DeviceMix } from '../domain/DeviceMix.mjs';

export class DeviceMixAccess {
  #repository;
  #settings;
  #now;
  #queues = new Map();

  /**
   * @param {object} deps
   * @param {import('./ports/IMixStateRepository.mjs').IMixStateRepository} deps.repository
   * @param {import('./ports/IMixSettingsSource.mjs').IMixSettingsSource} deps.settings
   * @param {() => number} deps.now epoch ms
   */
  constructor({ repository, settings, now = () => Date.now() }) {
    this.#repository = repository;
    this.#settings = settings;
    this.#now = now;
  }

  now() { return this.#now(); }

  #queue(deviceId, fn) {
    const prev = this.#queues.get(deviceId) ?? Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => {});
    this.#queues.set(deviceId, tail);
    tail.then(() => { if (this.#queues.get(deviceId) === tail) this.#queues.delete(deviceId); });
    return run;
  }

  /**
   * Run `fn({ mix, settings })` on the device's mix in its queue. The mix is
   * loaded, or seeded from the effective defaults (and then always saved). A
   * stored mix that cannot be used is served from the defaults in memory and
   * saved only when `fn` changes it.
   * `fn` returns `{ result, dirty }`; a dirty mix is saved before the result
   * is answered. Unknown devices answer `{ ok: false, code: 'DEVICE_NOT_FOUND' }`;
   * a known device with no mix `{ ok: false, code: 'NO_MIX' }` unless
   * `create` (a surface declaration) is set.
   */
  async withMix(deviceId, fn, { create = false } = {}) {
    const { known, configured = false, settings } = this.#settings.forDevice(deviceId);
    if (!known) return { ok: false, code: 'DEVICE_NOT_FOUND' };
    return this.#queue(deviceId, async () => {
      const loaded = await this.#repository.load(deviceId);
      const unreadable = loaded?.unreadable === true;
      const record = unreadable ? null : loaded;
      const declared = record?.declared !== null && typeof record?.declared === 'object';
      if (!configured && !declared && !create) return { ok: false, code: 'NO_MIX' };
      const seeded = !record;
      const mix = seeded
        ? DeviceMix.seed({ deviceId, defaults: settings.defaults, now: this.#now() })
        : DeviceMix.fromRecord(record, { defaults: settings.defaults, deviceId });
      const { result, dirty = false } = await fn({ mix, settings });
      if ((seeded && !unreadable) || dirty) await this.#repository.save(mix.toRecord());
      return result;
    });
  }

  /** The view of a mix under its settings, with the household content trims. */
  async viewOf(mix, settings) {
    const contentTrims = await this.#repository.loadContentTrims();
    return mix.view({
      locks: settings.locks, step: settings.step, rangeDb: settings.rangeDb, curveKind: settings.curveKind,
      phoneVolume: settings.phoneVolume, contentTrims,
    });
  }

  mergeContentTrims(entries, opts) {
    return this.#repository.mergeContentTrims(entries, opts);
  }

  setContentTrim(selector, db) {
    return this.#repository.setContentTrim(selector, db);
  }
}

export default DeviceMixAccess;
