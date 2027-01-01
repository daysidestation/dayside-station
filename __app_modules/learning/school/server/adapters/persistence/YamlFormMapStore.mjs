/**
 * YAML persistence for printed OMR form maps (spec §3.3).
 *
 *   <dataDir>/household/school/artifacts/print/forms/{formId}.yml
 *
 * The form id is the issued artifact id, so a reprint (same artifact) resolves
 * to the identical map and a remediation variant (new artifact) gets its own.
 * Writes are first-wins: the map describes paper that has already come out of
 * the printer, and rewriting it would silently re-point a scan at geometry that
 * was never on the sheet in the child's hand.
 */
import path from 'path';
import { IFormMapStore } from "../../application/ports/IFormMapStore.mjs";
import { loadYamlForUpdate, saveYaml } from '#system/utils/FileIO.mjs';

const FORM_ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

const isMap = value => Object.prototype.toString.call(value) === '[object Object]';
const isSafeFormId = (id) => typeof id === 'string' && FORM_ID_RE.test(id);

export class YamlFormMapStore extends IFormMapStore {
  #configService;
  #writeChain = Promise.resolve();

  constructor(config = {}) {
    super();
    if (!config.configService || typeof config.configService.getHouseholdPath !== 'function') {
      throw new Error('YamlFormMapStore: configService with getHouseholdPath() is required');
    }
    this.#configService = config.configService;
  }

  #root() { return this.#configService.getHouseholdPath('school/artifacts/print/forms'); }

  #fileFor(formId) { return path.join(this.#root(), `${formId}.yml`); }

  /** @inheritdoc */
  async put(formId, formMap) {
    if (!isSafeFormId(formId)) throw new Error(`YamlFormMapStore: unsafe formId: ${formId}`);
    if (!isMap(formMap)) {
      throw new Error('YamlFormMapStore: formMap must be a mapping');
    }
    const queued = this.#writeChain.then(() => {
      const file = this.#fileFor(formId);
      const existing = loadYamlForUpdate(file, isMap);
      // First write wins — see the header: the paper is already printed.
      if (existing.found) return existing.value;
      saveYaml(file, formMap, { noRefs: true });
      return formMap;
    });
    this.#writeChain = queued.catch(() => {});
    return queued;
  }

  /** @inheritdoc */
  async get(formId) {
    if (!isSafeFormId(formId)) return null;
    try {
      return loadYamlForUpdate(this.#fileFor(formId), isMap).value ?? null;
    } catch {
      // Missing OR unreadable: the caller prints an explanation slip either way.
      return null;
    }
  }
}

export default YamlFormMapStore;
