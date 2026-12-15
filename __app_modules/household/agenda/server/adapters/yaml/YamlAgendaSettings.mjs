/**
 * The household's agenda settings, `agendas/config.yml`, read as the file is
 * now (the boot config is loaded once; a data step that sets the materializer
 * must take effect at once). Two flags are read here:
 *   - `materializer`: exactly `series` reads open dates from the series files;
 *   - `held_reads`: exactly `closed` reads held values, held columns and
 *     cursors from the closed date files (Phase 9);
 *   - `planner`: exactly `series` makes the series files the planner's
 *     source (Phase 10): its commands go to the series, and the program is no
 *     longer written (anything else is `program`).
 * Anything else is `legacy`. A missing file is `legacy`; a malformed one is
 * `legacy` and logged once per distinct content.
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
    return this.#config(householdId)?.materializer === 'series' ? 'series' : 'legacy';
  }

  heldReads(householdId) {
    return this.#config(householdId)?.held_reads === 'closed' ? 'closed' : 'legacy';
  }

  planner(householdId) {
    return this.#config(householdId)?.planner === 'series' ? 'series' : 'program';
  }

  /** The file as it is now; null when missing or malformed (logged once per distinct content). */
  #config(householdId) {
    let text;
    try {
      text = readTextFromPath(path.join(this.pathForHousehold(householdId), 'agendas', 'config.yml'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return yaml.load(text);
    } catch {
      if (this.#reported !== text) {
        this.#reported = text;
        this.logger.warn?.('agenda.settings.unreadable', { file: 'config.yml' });
      }
      return null;
    }
  }
}
