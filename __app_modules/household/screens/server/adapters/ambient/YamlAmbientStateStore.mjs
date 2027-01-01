import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { loadYamlForUpdate, getLinkStatsIfPresent, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const session = value => isRecord(value) && typeof value.key === 'string' && value.key.length > 0;
function runtimeState({ owned, handled }) {
  if (owned != null && !(session(owned) && typeof owned.device === 'string' && owned.device)
    && !(isRecord(owned) && Object.entries(owned).every(([id, own]) =>
      session(own) && (own.device === undefined || own.device === id)))) return false;
  return handled === undefined || (isRecord(handled) && Object.values(handled).every(day =>
    isRecord(day) && Object.values(day).every(edge => isRecord(edge) &&
      (!edge.endHandled || edge.startHandled === true) &&
      ['startHandled', 'endHandled'].every(key => edge[key] === undefined || typeof edge[key] === 'boolean'))));
}

const stateOf = doc => ({ owned: doc.owned ?? null, handled: doc.handled ?? {} });

export class YamlAmbientStateStore {
  #base;
  #logger;
  #before;

  constructor({ dataDir, logger = console }) {
    this.#base = path.join(dataDir, 'system', 'state', 'ambient-runtime');
    this.#logger = logger;
  }

  #read() {
    const yml = getLinkStatsIfPresent(this.#base + '.yml');
    const yaml = getLinkStatsIfPresent(this.#base + '.yaml');
    if ((yml && yaml) || (yml ?? yaml)?.isSymbolicLink()) throw new Error('Reconcile ambient state paths');
    const { file, value } = loadYamlForUpdate(this.#base, isRecord);
    return { file: file ?? this.#base + '.yml', doc: value ?? {} };
  }

  // Retain the old display fallback, but never use it to decide a device action.
  async load() {
    try { return stateOf(this.#read().doc); }
    catch {
      this.#logger.warn?.('ambient.state.read_failed', {});
      return { owned: null, handled: {} };
    }
  }

  async loadForTick() {
    this.#before = undefined;
    try {
      const current = this.#read();
      if (!runtimeState(current.doc)) throw new Error('Invalid ambient state');
      this.#before = current;
      return stateOf(structuredClone(current.doc));
    } catch {
      this.#logger.warn?.('ambient.state.read_failed', {});
      throw new Error('Cannot read ambient state. Restore a verified copy before the next tick.');
    }
  }

  async save(state) {
    try {
      const current = this.#read();
      if (!runtimeState(current.doc) || (this.#before && !isDeepStrictEqual(this.#before, current)))
        throw new Error('Ambient state changed during the tick');
      const doc = { ...current.doc, ...stateOf(state) };
      saveYamlToPathAtomic(current.file, doc, { preserveMode: true, lineWidth: -1 });
      this.#before = undefined;
    } catch {
      this.#logger.warn?.('ambient.state.write_failed', {});
      throw new Error('Cannot save ambient state. Reconcile changes before restarting the scheduler.');
    }
  }
}

export default YamlAmbientStateStore;
