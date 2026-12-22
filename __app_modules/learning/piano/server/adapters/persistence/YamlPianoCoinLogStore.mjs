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
 *   created: ISO   # when this file was first made
 *   seeded: ISO    # when the coins from before the log were written (absent until then)
 *   entries:
 *     - { at: ISO|null, scoreId: 'files:…', unitId: 'a', metal: bronze|silver|gold, start: 0, end: 7, fingerprint: '…' }
 *
 * Append-only by contract. `start` and `end` are the unit's bars as the plan
 * counts them, kept so an edited plan cannot earn the same bars twice.
 *
 * A log this process has seen and that is gone again, or that now has fewer
 * entries (cut short, or an older copy synced over it), is an error, never the
 * truth: appending then would replace the player's history. A restart forgets
 * what was seen, so a log made again in that gap is known by `created`.
 * See __docs/reference/piano/sheet-music-player.md (Coin log).
 */
export class YamlPianoCoinLogStore {
  #counts = new Map(); // file -> the most entries it has held in this process
  #now;
  #recent;

  constructor({ usersDir, now = () => Date.now() }) {
    if (!usersDir) throw new Error('YamlPianoCoinLogStore requires usersDir');
    this.usersDir = usersDir;
    this.#now = now;
    this.#recent = createRecentFiles({ now });
  }

  #file(userId) {
    if (!ID.test(String(userId))) throw new Error('Invalid piano profile');
    return path.join(this.usersDir, String(userId), 'apps', 'piano', 'coin-log.yml');
  }

  /** The stored log, or null when this player has never had a log. */
  #read(userId) {
    const file = this.#file(userId);
    if (!fileExists(file)) {
      if (this.#counts.has(file)) throw new Error('Coin log was here before and is missing');
      return null;
    }
    // Seen from now on, also when the read below fails.
    const most = this.#counts.get(file) ?? 0;
    this.#counts.set(file, most);
    const stored = YAML.parse(readTextFromPath(file), { uniqueKeys: true });
    // An empty or cut-short file must not read as "no coins".
    if (!Array.isArray(stored?.entries)) throw new Error('Coin log has no entries list');
    if (stored.entries.length < most) throw new Error(`Coin log lost entries: ${stored.entries.length} of ${most}`);
    this.#counts.set(file, stored.entries.length);
    return { created: stored.created ?? null, seeded: stored.seeded ?? null, entries: stored.entries };
  }

  list(userId) {
    return this.#read(userId)?.entries ?? [];
  }

  isSeeded(userId) {
    return Boolean(this.#read(userId)?.seeded);
  }

  readForWeek(userId, { from, to }) {
    // Noted on every read, so the first hour counts from the first look at the week whether or not the file is there.
    const { fresh } = this.#recent.gone(this.#file(userId), { from, to }, []);
    const log = this.#read(userId);
    return { entries: log?.entries ?? [], fresh: log === null && fresh, exists: log !== null, created: log?.created ?? null };
  }

  append(userId, added, { seeded = false } = {}) {
    const file = this.#file(userId);
    const log = this.#read(userId);
    const at = new Date(this.#now()).toISOString();
    const entries = [...(log?.entries ?? []), ...added];
    const mark = log?.seeded ?? (seeded ? at : null);
    saveYamlToPathAtomic(file, { schema: COIN_LOG_SCHEMA, created: log ? log.created : at, ...(mark ? { seeded: mark } : {}), entries }, { durable: true });
    this.#counts.set(file, entries.length);
    return true;
  }
}

export default YamlPianoCoinLogStore;
