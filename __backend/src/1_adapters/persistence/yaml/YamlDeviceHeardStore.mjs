/**
 * When each device was last heard and which build it said it runs, so a restart of the server forgets nobody.
 *
 * Path: hardware/device-heard (DataService appends .yml), household-shared.
 */
const PATH = 'hardware/device-heard';

export class YamlDeviceHeardStore {
  #dataService;

  constructor({ dataService }) { this.#dataService = dataService; }

  load() { return this.#dataService.household.read(PATH) ?? {}; }

  save(heard) { this.#dataService.household.write(PATH, heard); }
}
