/**
 * YamlMixStateRepository — Device Mix records and content trims as YAML.
 *
 *   <basePath>/devices/<deviceId>.yml   one Device Mix
 *   <basePath>/content-trims.yml        { '<selector>': <dB>, ... }
 *
 * Writes are serialized in-process and atomic on disk. A device id that is
 * not a plain file name (`../x`, `a/b`, `browser:<token>`) throws before any
 * path is built, so nothing is written outside `devices/`.
 */
import { loadYaml, saveYaml } from '#system/utils/FileIO.mjs';
import { clampTrimDb } from '#shared/contracts/audio-mix/levels.mjs';
import { IMixStateRepository } from '../application/ports/IMixStateRepository.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function assertSafeId(deviceId) {
  if (typeof deviceId !== 'string' || !SAFE_ID.test(deviceId)) {
    const err = new Error(`audio-mix: unsafe device id ${JSON.stringify(deviceId)}`);
    err.code = 'INVALID_DEVICE_ID';
    throw err;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export class YamlMixStateRepository extends IMixStateRepository {
  #basePath;
  #chain = Promise.resolve();

  /** @param {{basePath: string}} deps the state directory */
  constructor({ basePath } = {}) {
    super();
    if (typeof basePath !== 'string' || !basePath) throw new Error('YamlMixStateRepository requires a basePath');
    this.#basePath = basePath.replace(/\/+$/, '');
  }

  #devicePath(deviceId) { return `${this.#basePath}/devices/${deviceId}.yml`; }
  #trimsPath() { return `${this.#basePath}/content-trims.yml`; }

  #serial(fn) {
    const run = this.#chain.then(fn);
    this.#chain = run.catch(() => {});
    return run;
  }

  async load(deviceId) {
    assertSafeId(deviceId);
    await this.#chain;
    const doc = loadYaml(this.#devicePath(deviceId));
    return isObj(doc) ? doc : null;
  }

  async save(record) {
    assertSafeId(record?.deviceId);
    return this.#serial(() => saveYaml(this.#devicePath(record.deviceId), record));
  }

  #readTrims() {
    const doc = loadYaml(this.#trimsPath());
    return isObj(doc) ? doc : {};
  }

  async loadContentTrims() {
    await this.#chain;
    return this.#readTrims();
  }

  async mergeContentTrims(entries) {
    return this.#serial(() => {
      const current = this.#readTrims();
      let added = 0;
      for (const [selector, value] of Object.entries(isObj(entries) ? entries : {})) {
        if (!selector || typeof value !== 'number' || !Number.isFinite(value)) continue;
        if (Object.prototype.hasOwnProperty.call(current, selector)) continue;
        current[selector] = clampTrimDb(value);
        added += 1;
      }
      if (added > 0) saveYaml(this.#trimsPath(), current);
      return { added };
    });
  }
}

export default YamlMixStateRepository;
