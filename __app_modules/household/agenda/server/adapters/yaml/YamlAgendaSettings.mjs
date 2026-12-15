/**
 * The household's agenda settings, `agendas/config.yml`, read as the file is
 * now (the boot config is loaded once; a data step that sets the materializer
 * must take effect at once). Only the materializer flag is read here: exactly
 * `series` reads open dates from the series files, anything else is `legacy`.
 * A missing file is `legacy`; a malformed one is `legacy` and logged once per
 * distinct content.
 */
import path from 'node:path';
import yaml from 'js-yaml';
import { readTextFromPath } from '#system/utils/FileIO.mjs';

export class YamlAgendaSettings {
  #reported = null;

  constructor({ pathForHousehold, logger = console }) {
    if (typeof pathForHousehold !== 'function') throw new Error('pathForHousehold required');
    this.pathForHousehold = pathForHousehold;
    this.logger = logger;
  }

  materializer(householdId) {
    let text;
    try {
      text = readTextFromPath(path.join(this.pathForHousehold(householdId), 'agendas', 'config.yml'));
    } catch (error) {
      if (error.code === 'ENOENT') return 'legacy';
      throw error;
    }
    let config;
    try {
      config = yaml.load(text);
    } catch {
      if (this.#reported !== text) {
        this.#reported = text;
        this.logger.warn?.('agenda.settings.unreadable', { file: 'config.yml' });
      }
      return 'legacy';
    }
    return config?.materializer === 'series' ? 'series' : 'legacy';
  }
}
