import path from 'node:path';
import YAML from 'yaml';
import { fileExists, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
export const PIECE_LOG_SCHEMA = 'piano.piece-log/v1';

/**
 * The dated whole-piece certification log: `users/{id}/apps/piano/piece-log.yml`.
 *
 *   schema: piano.piece-log/v1
 *   seeded: ISO        # when the levels from before medallions were dated were written (absent until then)
 *   entries:
 *     - { at: ISO|null, scoreId: 'files:…', level: bronze|silver|gold, passages: 12, fingerprint: '…' }
 *     - { at: ISO, scoreId: 'files:…', level: polish-mark-50|polish-mark-75|polish-diamond, passages: null, fingerprint: '…', tempoPercent: 92, score: 97 }
 *
 * Append-only by contract. Passage certification is derived on every read and
 * carries no "the whole piece was finished on" date, so this file is the only
 * record of WHEN a piece first became all Bronze, all Silver or all Gold, and of when it
 * earned its Polish marks and diamond (written by PianoPolishReward). Old files also hold `polish-gem`,
 * which is retired: read, never written.
 * See __docs/reference/piano/sheet-music-player.md (Piece log).
 */
export class YamlPianoPieceLogStore {
  constructor({ usersDir }) {
    if (!usersDir) throw new Error('YamlPianoPieceLogStore requires usersDir');
    this.usersDir = usersDir;
  }

  #file(userId) {
    if (!ID.test(String(userId))) throw new Error('Invalid piano profile');
    return path.join(this.usersDir, String(userId), 'apps', 'piano', 'piece-log.yml');
  }

  /** Throws when the file exists and cannot be read. One with no entries list was cut short: it is not an empty log. */
  #read(userId) {
    const file = this.#file(userId);
    if (!fileExists(file)) return { seeded: null, entries: [] };
    const stored = YAML.parse(readTextFromPath(file), { uniqueKeys: true });
    if (!Array.isArray(stored?.entries)) throw new Error('Piece log has no entries list');
    return { seeded: stored.seeded ?? null, entries: stored.entries };
  }

  #save(userId, { seeded, entries }) {
    saveYamlToPathAtomic(this.#file(userId), { schema: PIECE_LOG_SCHEMA, ...(seeded ? { seeded } : {}), entries }, { durable: true });
    return true;
  }

  /** Every entry, oldest first. Throws as `#read` does. */
  list(userId) {
    return this.#read(userId).entries;
  }

  isSeeded(userId) {
    return Boolean(this.#read(userId).seeded);
  }

  append(userId, ...added) {
    const { seeded, entries } = this.#read(userId);
    return this.#save(userId, { seeded, entries: [...entries, ...added] });
  }

  /** Appends the older levels and marks that done, in one write. */
  seed(userId, added, at) {
    const { seeded, entries } = this.#read(userId);
    return this.#save(userId, { seeded: seeded ?? at, entries: [...entries, ...added] });
  }
}

export default YamlPianoPieceLogStore;
