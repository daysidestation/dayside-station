import path from 'node:path';
import YAML from 'yaml';
import { fileExists, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { createRecentFiles } from '#system/utils/recentFiles.mjs';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
export const COIN_LOG_SCHEMA = 'piano.coin-log/v1';

/**
 * The dated coin log: `users/{id}/apps/piano/coin-log.yml`.
 *
 *   schema: piano.coin-log/v1
 *   entries:
 *     - { at: ISO, scoreId: 'files:…', unitId: 'a', metal: bronze|silver|gold, start: 0, end: 7, fingerprint: '…' }
 *
 * Append-only by contract. `start` and `end` are the unit's bars as the plan
 * counts them, kept so an edited plan cannot earn the same bars twice.
 *
 * A log this process has seen and that is gone again is an error, never an
 * empty log: a synced folder can lose a file for a moment, and appending then
 * would replace the player's whole history with one entry.
 * See __docs/reference/piano/sheet-music-player.md (Coin log).
 */
export class YamlPianoCoinLogStore {
  #seen = new Set();
  #recent;

  constructor({ usersDir, now = () => Date.now() }) {
    if (!usersDir) throw new Error('YamlPianoCoinLogStore requires usersDir');
    this.usersDir = usersDir;
    this.#recent = createRecentFiles({ now });
  }

  #file(userId) {
    if (!ID.test(String(userId))) throw new Error('Invalid piano profile');
    return path.join(this.usersDir, String(userId), 'apps', 'piano', 'coin-log.yml');
  }

  /** The stored entries, or null when this player has never had a log. */
  #read(userId) {
    const file = this.#file(userId);
    if (!fileExists(file)) {
      if (this.#seen.has(file)) throw new Error('Coin log was here before and is missing');
      return null;
    }
    this.#seen.add(file);
    const stored = YAML.parse(readTextFromPath(file), { uniqueKeys: true });
    // An empty or cut-short file must not read as "no coins".
    if (!Array.isArray(stored?.entries)) throw new Error('Coin log has no entries list');
    return stored.entries;
  }

  list(userId) {
    return this.#read(userId) ?? [];
  }

  readForWeek(userId, { from, to }) {
    // Noted on every read, so the first hour counts from the first look at the week whether or not the file is there.
    const { fresh } = this.#recent.gone(this.#file(userId), { from, to }, []);
    const entries = this.#read(userId);
    return { entries: entries ?? [], fresh: entries === null && fresh };
  }

  append(userId, added) {
    const file = this.#file(userId);
    saveYamlToPathAtomic(file, { schema: COIN_LOG_SCHEMA, entries: [...this.list(userId), ...added] }, { durable: true });
    this.#seen.add(file);
    return true;
  }
}

export default YamlPianoCoinLogStore;
