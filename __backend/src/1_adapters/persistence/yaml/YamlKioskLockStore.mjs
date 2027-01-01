import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '#system/utils/canonicalJson.mjs';

// The household shares one watch. Restarting must retain push receipts.
const PATH = 'hardware/kiosk-lock';

function valid(records) {
  return isRecord(records) && Object.values(records).every(record =>
    isRecord(record) && ['since', 'checkedAt', 'pushedAt', 'silentSince', 'releasedSince', 'unlockedSince']
      .every(key => record[key] == null || (Number.isFinite(record[key]) && Number.isFinite(new Date(record[key]).getTime()))));
}

export class YamlKioskLockStore {
  #household;
  #snapshot;

  constructor({ dataService }) { this.#household = dataService.household; }

  #read() {
    const household = this.#household;
    let records;
    if (household.readStrictEntry) {
      const entry = household.readStrictEntry(PATH);
      records = entry.found === false ? {} : entry.value;
    } else {
      records = household.read(PATH) ?? {};
    }
    if (!valid(records)) throw new Error('Invalid kiosk lock history. Restore a verified copy.');
    return records;
  }

  load() {
    this.#snapshot = undefined;
    const records = this.#read();
    this.#snapshot = structuredClone(records);
    return structuredClone(records);
  }

  save(records) {
    if (!valid(records) || !isDeepStrictEqual(this.#snapshot, this.#read())) {
      throw new Error('Kiosk lock history changed. Reconcile and reload the watch before saving.');
    }
    const household = this.#household;
    if ((household.writeAtomic ?? household.write).call(household, PATH, records) === false)
      throw new Error('Could not save kiosk lock history');
    this.#snapshot = structuredClone(records);
  }
}
