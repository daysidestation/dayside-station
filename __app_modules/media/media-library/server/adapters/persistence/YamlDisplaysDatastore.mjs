/**
 * YamlDisplaysDatastore — what stands on On display, and what was last built for it.
 *
 *   household[-{id}]/media/displays.yml              the household's own file, also edited by hand:
 *     a change keeps its comments and every field nobody here knows
 *     tabs:     [ {id, name, displays: [display id], up?, hidden?} ]    without it, one page
 *     displays: [ {id, name, query, note?, up?, turn?, rows?, pins?, leaveOut?} ]
 *   household[-{id}]/media/displays-versions/        the file as it was before each of the last 50 changes
 *   household[-{id}]/media/displays-front/<id>.yml   what fills a display (DisplaysService),
 *     for the household: unfiltered, with the facts content limits read. Never sent as it is.
 *
 * `ownDisplaysDatastore`: the same three under users/<person>/apps/media/, for a person's own displays.
 * There a method's first argument is the person, and a display holds its `lines` itself or names a query.
 */
import path from 'path';
import { amendYamlText, openYamlText, replaceYamlText } from '#system/utils/yamlAmend.mjs';
import { readHouseholdYamlFile, writeHouseholdYamlFile } from './HouseholdYamlFile.mjs';

const SAFE_ID = /^~?[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;

export class YamlDisplaysDatastore {
  #configService;
  #folder;

  /**
   * @param {{configService: Object, folder?: (place: string|undefined) => string}} config - `folder`: where the files of a
   *   place are; the household's without it
   */
  constructor({ configService, folder = null } = {}) {
    if (!configService?.getHouseholdPath) throw new TypeError('YamlDisplaysDatastore requires configService');
    this.#configService = configService;
    this.#folder = folder ?? ((householdId) => configService.getHouseholdPath('media', householdId));
  }

  #path(place, ...rest) {
    return path.join(this.#folder(place), ...rest);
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
    const { tabs = null, displays = null } = this.open(householdId).file;
    return { tabs, displays: displays ?? [] };
  }

  /**
   * The whole file to change, and its text for `replace`. Throws like `load`.
   * @returns {{text: string|null, file: Object}}
   */
  open(householdId) {
    const { text, value } = openYamlText(this.#path(householdId, 'displays'));
    if (value === null) return { text, file: {} };
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('displays.yml: neither tabs nor displays in it');
    for (const key of ['tabs', 'displays']) if ((value[key] ?? null) !== null && !Array.isArray(value[key])) throw new Error(`displays.yml: ${key} is not a list`);
    return { text, file: value };
  }

  /** Whether another household displays this query; when its file cannot be read, it may. */
  usedElsewhere(householdId, query) {
    const own = householdId ?? this.#configService.getDefaultHouseholdId?.();
    return (this.#configService.getAllHouseholdIds?.() ?? []).filter((id) => id !== own).some((id) => {
      try {
        return (this.open(id).file.displays ?? []).some((display) => display?.query === query);
      } catch {
        return true;
      }
    });
  }

  /**
   * Writes the file as it shall be, whole or not at all.
   * @param {{expect: string|null, file: Object, comments?: Object<string, string>}} change - `expect`: the text it was
   *   made from; when that is no longer the file's, throws YAML_CHANGED. `comments`: title id → what to write beside it
   * @returns {string} the new text
   */
  replace(householdId, { expect, file, comments = {} }) {
    const text = amendYamlText(expect ?? '', file, { comments, name: 'displays.yml' });
    this.putBack(householdId, { expect, text });
    return text;
  }

  /** Writes a text the file had before. */
  putBack(householdId, { expect, text }) {
    replaceYamlText(this.#path(householdId, 'displays'), { expect, text: text ?? '', versions: this.#path(householdId, 'displays-versions') });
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

const PERSON = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

/** The displays of single people. `uses(query)`: whether anybody's names this household query; when a file cannot be read, it may. */
export function ownDisplaysDatastore({ configService }) {
  const store = new YamlDisplaysDatastore({
    configService,
    folder: (person) => {
      if (!PERSON.test(person ?? '')) throw new Error('This is nobody\'s name');
      return path.join(configService.getUserDir(person), 'apps', 'media');
    },
  });
  store.uses = (query) => [...(configService.getAllUserProfiles?.() ?? new Map()).keys()].some((person) => {
    try {
      return (store.open(person).file.displays ?? []).some((display) => display?.query === query);
    } catch {
      return true;
    }
  });
  return store;
}

export default YamlDisplaysDatastore;
