/**
 * What each device last said it can see (HardwareManifests), so a restart of the server forgets nothing.
 *
 * Path: hardware/hardware-manifests.yml, household-shared: `{ schema: 1, devices, holders }`. Only the server writes it.
 */
import { loadYamlForUpdate, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IHardwareManifestStore } from '#apps/devices/ports/IHardwareManifestStore.mjs';

const PATH = 'hardware/hardware-manifests';
const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isList = value => Array.isArray(value) && value.every(item => isMap(item) && typeof item.key === 'string');
const isDevice = device => isMap(device) && Number.isFinite(Date.parse(device.receivedAt)) && isMap(device.interfaces)
  && Object.values(device.interfaces).every(section => isList(section?.items) && isList(section.gone));
const isManifests = document => isMap(document) && document.schema === 1 && isMap(document.devices) && isMap(document.holders)
  && Object.values(document.devices).every(isDevice);

export class YamlHardwareManifestStore extends IHardwareManifestStore {
  #resolve;

  /** @param {{ resolvePath: (relativePath: string, householdId: string) => string }} deps `dataService.household.resolvePath` */
  constructor({ resolvePath }) {
    super();
    this.#resolve = resolvePath;
  }

  load(householdId) {
    const { found, value } = loadYamlForUpdate(this.#resolve(PATH, householdId), isManifests);
    return found ? { devices: value.devices, holders: value.holders } : null;
  }

  save(householdId, { devices, holders }) {
    saveYamlToPathAtomic(this.#resolve(PATH, householdId), { schema: 1, devices, holders });
  }
}
