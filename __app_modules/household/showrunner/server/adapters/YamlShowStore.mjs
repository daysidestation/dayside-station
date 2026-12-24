import path from 'path';
import { listYamlFiles, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const SHOW_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const isMapping = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * `<directory>/shows/<id>.yml`, written by hand, and `<directory>/state.yml`, where
 * the show has got to. A missing folder is an empty list.
 */
export class YamlShowStore {
  #directory; #logger;

  constructor({ directory, logger }) { this.#directory = directory; this.#logger = logger; }

  listShows() {
    try { return [...new Set(listYamlFiles(this.#shows).filter((name) => SHOW_ID.test(name)))].sort(); } catch (error) {
      this.#logger.warn?.('showrunner.shows.unreadable', { code: error.code ?? null });
      return [];
    }
  }

  /** @returns {{ raw: unknown } | { error: string } | null} null when there is no such file */
  readShow(id) {
    if (!SHOW_ID.test(id)) return null;
    for (const extension of ['yml', 'yaml']) {
      try { return { raw: readYamlFromPath(path.join(this.#shows, `${id}.${extension}`)) }; } catch (error) {
        if (error.code === 'ENOENT') continue;
        this.#logger.warn?.('showrunner.show.unreadable', { showId: id, line: error.mark?.line ?? null, code: error.code ?? null });
        return { error: 'unreadable' };
      }
    }
    return null;
  }

  readState() {
    try {
      const state = readYamlFromPath(this.#state);
      return isMapping(state) ? state : null;
    } catch (error) {
      if (error.code !== 'ENOENT') this.#logger.warn?.('showrunner.state.unreadable', { code: error.code ?? null });
      return null;
    }
  }

  writeState(state) { saveYamlToPathAtomic(this.#state, state, { preserveMode: true, noRefs: true }); }

  get #shows() { return path.join(this.#directory, 'shows'); }
  get #state() { return path.join(this.#directory, 'state.yml'); }
}
