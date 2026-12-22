import path from 'node:path';
import yaml from 'js-yaml';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { fileExists, readTextFromPath, writeBinaryAtomic } from '#system/utils/FileIO.mjs';
import { unavailable } from '#shared-contracts/setupProblems.mjs';

const RECORD = 'system/setup/apps.yml';

/** The settings files setup writes, and its record of what it last wrote. */
export class YamlAppSetupStore {
  #dataDir;
  constructor({ dataDir }) { this.#dataDir = dataDir; }

  readRecord() {
    const raw = this.#read(RECORD);
    if (raw === null) return { version: 1, apps: {} };
    const record = yaml.load(raw);
    if (!isRecord(record) || record.version !== 1 || !isRecord(record.apps)
      || Object.values(record.apps).some(entry => !isRecord(entry) || !isRecord(entry.answers))) unavailable();
    return record;
  }

  writeRecord(record) { this.#write(RECORD, yaml.dump(record, { noRefs: true, lineWidth: -1 })); }

  /** Settings kept under another name the server also reads count as the household's own. */
  readConfig(relative, app) {
    return this.#read(relative) ?? this.#read(relative.replace(/\.yml$/, '.yaml')) ?? this.#read(`system/config/${app}.yml`);
  }

  writeConfig(relative, content) { this.#write(relative, content); }

  #read(relative) {
    const file = path.join(this.#dataDir, relative);
    return fileExists(file) ? readTextFromPath(file) : null;
  }

  #write(relative, content) { writeBinaryAtomic(path.join(this.#dataDir, relative), Buffer.from(content), { durable: true }); }
}
