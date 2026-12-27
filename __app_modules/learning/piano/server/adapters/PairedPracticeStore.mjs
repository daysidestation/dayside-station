import { createHash } from 'node:crypto';
import { join } from 'node:path';
import YAML from 'yaml';
import { fileExists, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

function orderedFields(_key, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

/** One file per installation pair. Only the server-issued session names a file. */
export class PairedPracticeStore {
  constructor({ root }) { this.root = root; }

  signature(result) {
    return createHash('sha256').update(JSON.stringify(result ?? null, orderedFields)).digest('hex');
  }

  #file(sessionId) {
    if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) throw new Error('Invalid pair session');
    return join(this.root, sessionId + '.yml');
  }

  load(sessionId) {
    const file = this.#file(sessionId);
    if (!fileExists(file)) return { sequence: 0, checkpoint: null };
    const state = YAML.parse(readTextFromPath(file));
    if (!Number.isSafeInteger(state?.sequence) || state.sequence < 0 ||
        (state.checkpoint !== null && (state.checkpoint?.sessionId !== sessionId || state.checkpoint.sequence !== state.sequence))) {
      throw new Error('Invalid paired practice record');
    }
    return state;
  }

  save(sessionId, state) {
    saveYamlToPathAtomic(this.#file(sessionId), state, { durable: true });
  }
}
