/**
 * YamlMixStateRepository — Device Mix records and content trims as YAML.
 *
 *   <basePath>/devices/<deviceId>.yml   one Device Mix
 *   <basePath>/content-trims.yml        { '<selector>': <dB>, ... }
 *
 * Writes are serialized in-process and atomic on disk. A device id that is
 * not a plain file name (`../x`, `a/b`, `browser:<token>`) throws before any
 * path is built, so nothing is written outside `devices/`.
 *
 * Content trims are read on every view, so they are kept in memory and
 * re-read only when the file's signature changes (a hand edit is still
 * seen). A device file that is not valid YAML (or not a mapping) loads as
 * no record and warns, so the mix is re-seeded from its defaults. A content-trims file that is not valid YAML reads as no trims and
 * warns once — one bad file must not fail every screen's mix — and is never
 * overwritten by a merge, so nobody's edits are lost to it.
 */
import { loadYamlSafe, saveYaml, yamlExists, fileSignature } from '#system/utils/FileIO.mjs';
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
  #logger;
  #chain = Promise.resolve();
  /** { signature, trims, corrupt } of the content-trims file as last read */
  #trimsCache = null;
  #warnedSignature = null;

  /** @param {{basePath: string, logger?: object}} deps basePath = the state directory */
  constructor({ basePath, logger = console } = {}) {
    super();
    if (typeof basePath !== 'string' || !basePath) throw new Error('YamlMixStateRepository requires a basePath');
    this.#basePath = basePath.replace(/\/+$/, '');
    this.#logger = logger;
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
    const path = this.#devicePath(deviceId);
    const doc = loadYamlSafe(path);
    if (isObj(doc)) return doc;
    // Not valid YAML, or not a mapping: read as no record, so the mix is
    // re-seeded from the defaults (and saved over it) instead of every read
    // failing for good.
    if (yamlExists(path)) this.#logger.warn?.('audio-mix.state.unreadable', { deviceId });
    return null;
  }

  async save(record) {
    assertSafeId(record?.deviceId);
    return this.#serial(() => saveYaml(this.#devicePath(record.deviceId), record));
  }

  /** The trims as on disk now (cached by file signature). */
  #readTrims() {
    const path = this.#trimsPath();
    const signature = fileSignature(path);
    if (this.#trimsCache && this.#trimsCache.signature === signature) return this.#trimsCache;
    const doc = loadYamlSafe(path);
    const corrupt = doc === null && yamlExists(path);
    if (corrupt && this.#warnedSignature !== signature) {
      this.#warnedSignature = signature;
      this.#logger.warn?.('audio-mix.content-trims.unreadable', { file: 'content-trims.yml' });
    }
    this.#trimsCache = { signature, trims: isObj(doc) ? doc : {}, corrupt };
    return this.#trimsCache;
  }

  async loadContentTrims() {
    await this.#chain;
    return { ...this.#readTrims().trims };
  }

  async mergeContentTrims(entries) {
    return this.#serial(() => {
      const read = this.#readTrims();
      if (read.corrupt) {
        this.#logger.warn?.('audio-mix.content-trims.merge-skipped', { reason: 'unreadable', entries: Object.keys(isObj(entries) ? entries : {}).length });
        return { added: 0 };
      }
      const current = { ...read.trims };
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
