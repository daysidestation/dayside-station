/**
 * What the lock watch knows about each kiosk, so a restart neither repeats a push nor forgets one.
 *
 * Path: hardware/kiosk-lock (DataService appends .yml), household-shared. Machine-written.
 */
const PATH = 'hardware/kiosk-lock';

export class YamlKioskLockStore {
  #dataService;

  constructor({ dataService }) { this.#dataService = dataService; }

  load() { return this.#dataService.household.read(PATH) ?? {}; }

  save(records) { this.#dataService.household.write(PATH, records); }
}
