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
 * seen). A device file that is not valid YAML, or not a mapping, loads as
 * `{ unreadable: true }` and warns: the caller serves defaults from memory and
 * must not save them for a read. When a person does change that mix, `save`
 * first keeps the old bytes beside the file (`<file>.unreadable-<hash>`).
 *
 * A content-trims file that is not a readable mapping reads as no trims and
 * warns once (one bad file must not fail every screen's mix) and is never
 * overwritten by a merge or a set, so nobody's edits are lost to it.
 */
import { loadYamlSafe, saveYaml, yamlExists, fileSignature, keepUnreadableCopy } from '#system/utils/FileIO.mjs';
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
    if (!yamlExists(path)) return null;
    this.#logger.warn?.('audio-mix.state.unreadable', { deviceId });
    return { unreadable: true };
  }

  async save(record) {
    assertSafeId(record?.deviceId);
    return this.#serial(() => {
      const path = this.#devicePath(record.deviceId);
      if (yamlExists(path) && !isObj(loadYamlSafe(path))) {
        keepUnreadableCopy(path);
        this.#logger.warn?.('audio-mix.state.unreadable_kept', { deviceId: record.deviceId });
      }
      saveYaml(path, record);
    });
  }

  /** The trims as on disk now (cached by file signature). */
  #readTrims() {
    const path = this.#trimsPath();
    const signature = fileSignature(path);
    if (this.#trimsCache && this.#trimsCache.signature === signature) return this.#trimsCache;
    const doc = loadYamlSafe(path);
    const corrupt = !isObj(doc) && yamlExists(path);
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

  /**
   * Add trims for selectors not yet present. With `replaces` ({ selector:
   * [earlier values] }), a present trim that still equals one of its earlier
   * values (what an older import wrote, unchanged since) is overwritten, or
   * removed when `entries` has none for it. Any other present trim is kept.
   */
  async mergeContentTrims(entries, { replaces = null } = {}) {
    return this.#serial(() => {
      const read = this.#readTrims();
      const withReplaces = isObj(replaces);
      if (read.corrupt) {
        this.#logger.warn?.('audio-mix.content-trims.merge-skipped', { reason: 'unreadable', entries: Object.keys(isObj(entries) ? entries : {}).length });
        return withReplaces ? { added: 0, replaced: 0, removed: 0 } : { added: 0 };
      }
      const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
      const current = { ...read.trims };
      const incoming = isObj(entries) ? entries : {};
      const earlier = (selector) => {
        const list = withReplaces && has(replaces, selector) && Array.isArray(replaces[selector]) ? replaces[selector] : [];
        const now = Number(current[selector]);
        return list.some((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(clampTrimDb(v) - now) < 1e-9);
      };
      let added = 0;
      let replaced = 0;
      let removed = 0;
      for (const [selector, value] of Object.entries(incoming)) {
        if (!selector || typeof value !== 'number' || !Number.isFinite(value)) continue;
        if (has(current, selector)) {
          if (!earlier(selector)) continue;
          if (current[selector] !== clampTrimDb(value)) replaced += 1;
          current[selector] = clampTrimDb(value);
          continue;
        }
        current[selector] = clampTrimDb(value);
        added += 1;
      }
      if (withReplaces) {
        for (const selector of Object.keys(replaces)) {
          if (has(incoming, selector) || !has(current, selector) || !earlier(selector)) continue;
          delete current[selector];
          removed += 1;
        }
      }
      if (added + replaced + removed > 0) saveYaml(this.#trimsPath(), current);
      return withReplaces ? { added, replaced, removed } : { added };
    });
  }
  /**
   * Set one content trim (clamped), whatever it held: a person moving the
   * control of what is playing. Never writes over an unreadable file.
   * @returns {Promise<{ok: true, previous: number|null, db: number} | {ok: false, code: 'TRIMS_UNREADABLE'}>}
   */
  async setContentTrim(selector, db) {
    return this.#serial(() => {
      const read = this.#readTrims();
      if (read.corrupt) {
        this.#logger.warn?.('audio-mix.content-trims.set-skipped', { reason: 'unreadable', selector });
        return { ok: false, code: 'TRIMS_UNREADABLE' };
      }
      const current = { ...read.trims };
      const before = Number(current[selector]);
      const previous = Object.prototype.hasOwnProperty.call(current, selector) && Number.isFinite(before) ? before : null;
      current[selector] = clampTrimDb(db);
      saveYaml(this.#trimsPath(), current);
      return { ok: true, previous, db: current[selector] };
    });
  }
}

export default YamlMixStateRepository;
