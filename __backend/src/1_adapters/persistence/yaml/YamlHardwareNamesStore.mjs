/**
 * The names the household gave its stations' equipment.
 *
 * Path: hardware/hardware-names.yml, household-shared:
 * `{ schema: 1, names: { <key>: { name, icon, note } }, hosts: { <host>: { <key>: { name, icon, note } } } }`.
 * People edit it too, so a save never replaces a file it could not read.
 */
import { loadYamlCachedEntry, loadYamlForUpdate, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IHardwareNamesStore } from '#apps/devices/ports/IHardwareNamesStore.mjs';

const PATH = 'hardware/hardware-names';
const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const optional = value => value == null || isMap(value);
const isNames = document => isMap(document) && (document.schema ?? 1) === 1 && optional(document.names)
  && optional(document.hosts) && Object.values(document.hosts ?? {}).every(optional);

export class YamlHardwareNamesStore extends IHardwareNamesStore {
  #resolve;

  /** @param {{ resolvePath: (relativePath: string, householdId: string) => string }} deps `dataService.household.resolvePath` */
  constructor({ resolvePath }) {
    super();
    this.#resolve = resolvePath;
  }

  read(householdId) {
    return loadYamlCachedEntry(this.#resolve(PATH, householdId)).value ?? null;
  }

  update(householdId, change) {
    const file = this.#resolve(PATH, householdId);
    const { found, value } = loadYamlForUpdate(file, isNames);
    const { names, hosts, ...others } = found ? value : { schema: 1 };
    const saved = { ...(names !== undefined && { names }), ...(hosts !== undefined && { hosts }) };
    saveYamlToPathAtomic(file, { ...others, ...change(saved) }, { preserveMode: true, lineWidth: -1 });
  }
}
