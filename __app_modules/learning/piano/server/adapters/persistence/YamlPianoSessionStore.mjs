import { join } from 'node:path';
import YAML from 'yaml';
import { fileExists, listYamlFiles, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

export const PIANO_SESSIONS_SCHEMA = 'piano.sessions/v1';
const MONTH = /^\d{4}-\d{2}$/;
const byStart = (a, b) => a.started.localeCompare(b.started);

/**
 * One file for each month (UTC) a session started in: `history/piano-sessions/YYYY-MM.yml`.
 *
 *   schema: piano.sessions/v1
 *   sessions:
 *     - { id: UUID, started: ISO, lastPlayed: ISO, notes: 1200, instrument: 'Digital Keyboard', player: userId|null }
 */
export class YamlPianoSessionStore {
  constructor({ root }) {
    if (!root) throw new Error('YamlPianoSessionStore requires root');
    this.root = root;
  }

  #file(month) { return join(this.root, `${month}.yml`); }

  #months() {
    return listYamlFiles(this.root).map(name => name.replace(/\.ya?ml$/, '')).filter(name => MONTH.test(name)).sort();
  }

  /** Throws when the file is there and cannot be understood: it is never taken for an empty month and written over. */
  #read(month) {
    if (!fileExists(this.#file(month))) return [];
    const sessions = YAML.parse(readTextFromPath(this.#file(month)))?.sessions;
    if (!Array.isArray(sessions)) throw new Error('Piano sessions file has no sessions list');
    return sessions;
  }

  #write(month, sessions) {
    saveYamlToPathAtomic(this.#file(month), { schema: PIANO_SESSIONS_SCHEMA, sessions: sessions.sort(byStart) }, { durable: true });
  }

  find(id) {
    for (const month of this.#months().reverse()) {
      const found = this.#read(month).find(session => session.id === id);
      if (found) return found;
    }
    return null;
  }

  /** Replaces the session with this ID, wherever it was. */
  save(session) {
    const month = session.started.slice(0, 7);
    const before = this.find(session.id)?.started.slice(0, 7);
    this.#write(month, [...this.#read(month).filter(({ id }) => id !== session.id), session]);
    if (before && before !== month) this.#write(before, this.#read(before).filter(({ id }) => id !== session.id));
  }

  /** Sessions that started from one time to another, both in milliseconds. */
  between(from, to) {
    const [first, last] = [from, to].map(time => new Date(time).toISOString().slice(0, 7));
    return this.#months().filter(month => month >= first && month <= last).flatMap(month => this.#read(month))
      .filter(({ started }) => Date.parse(started) >= from && Date.parse(started) <= to).sort(byStart);
  }
}

export default YamlPianoSessionStore;
