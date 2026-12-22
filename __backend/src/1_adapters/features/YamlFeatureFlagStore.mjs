import yaml from 'js-yaml';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { fileExists, readTextFromPath, writeBinaryAtomic } from '#system/utils/FileIO.mjs';

/** household/features.yml: `off:` names each switched-off app, since when, and by whom. */
export class YamlFeatureFlagStore {
  #file;
  constructor({ file }) { this.#file = file; }

  read() {
    if (!fileExists(this.#file)) return {};
    const saved = yaml.load(readTextFromPath(this.#file));
    if (!isRecord(saved) || saved.version !== 1 || !isRecord(saved.off)
      || Object.values(saved.off).some(entry => !isRecord(entry))) throw new Error('features.yml is not in the expected form');
    return saved.off;
  }

  write(off) {
    writeBinaryAtomic(this.#file, Buffer.from(yaml.dump({ version: 1, off }, { noRefs: true, lineWidth: -1 })), { durable: true });
  }
}
