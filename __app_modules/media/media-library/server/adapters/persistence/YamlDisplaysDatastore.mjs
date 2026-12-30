/**
 * YamlDisplaysDatastore — what stands on On display, and what was last built for it.
 *
 *   household[-{id}]/media/displays.yml              the household's own file, only read here
 *     tabs:     [ {id, name, displays: [display id], up?, hidden?} ]    without it, one page
 *     displays: [ {id, name, query, note?, up?, turn?, rows?, pins?, leaveOut?} ]
 *   household[-{id}]/media/displays-front/<id>.yml   what fills a display (DisplaysService),
 *     for the household: unfiltered, with the facts content limits read. Never sent as it is.
 */
import path from 'path';
import { readHouseholdYamlFile, writeHouseholdYamlFile } from './HouseholdYamlFile.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;

export class YamlDisplaysDatastore {
  #configService;

  /** @param {{configService: Object}} config - resolves household paths */
  constructor({ configService } = {}) {
    if (!configService?.getHouseholdPath) throw new TypeError('YamlDisplaysDatastore requires configService');
    this.#configService = configService;
  }

  #path(householdId, ...rest) {
    return path.join(this.#configService.getHouseholdPath('media', householdId), ...rest);
  }

  /** The id is the file's name, so one that is no plain word is refused. */
  #shelfPath(householdId, id) {
    if (!SAFE_ID.test(id)) throw new Error(`"${id}" cannot name a display's file: letters, numbers, - and _ only`);
    return this.#path(householdId, 'displays-front', id);
  }

  /**
   * As it is written: `readableDisplays` sorts out its entries. No file is an empty page. One
   * that cannot be read, or is no displays file, throws.
   * @returns {Promise<{tabs: Object[]|null, displays: Object[]}>}
   */
  async load(householdId) {
    const { found, value } = readHouseholdYamlFile(this.#path(householdId, 'displays'));
    if (!found || value === null || value === undefined) return { tabs: null, displays: [] };
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('displays.yml: neither tabs nor displays in it');
    const tabs = value.tabs ?? null;
    const displays = value.displays ?? [];
    if (!Array.isArray(displays)) throw new Error('displays.yml: displays is not a list');
    if (tabs !== null && !Array.isArray(tabs)) throw new Error('displays.yml: tabs is not a list');
    return { tabs, displays };
  }

  /** What was last saved, or null. */
  async loadShelf(householdId, id) {
    const { found, value } = readHouseholdYamlFile(this.#shelfPath(householdId, id));
    const titles = (list) => Array.isArray(list) && list.every((title) => typeof title?.id === 'string');
    const whole = found && titles(value?.titles) && titles(value.pinned) && Array.isArray(value.lines) && Number.isFinite(value.builtAt);
    return whole ? value : null;
  }

  async saveShelf(householdId, id, shelf) {
    writeHouseholdYamlFile(this.#shelfPath(householdId, id), shelf);
  }
}

export default YamlDisplaysDatastore;
