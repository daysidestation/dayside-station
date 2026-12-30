import { createHash } from 'node:crypto';
import { readTextFromPathAsync, writeFileAtomic } from '#system/utils/FileIO.mjs';

const keyOf = (url) => createHash('sha256').update(url).digest('base64url').slice(0, 22);

/**
 * Measured picture shapes in memory and in one small file, `{ <hash of the address>: shape }`,
 * the oldest dropped past `max`. An address is never written: an outside one can carry its own
 * access key. Losing the file loses only time. Writes are gathered for `saveDelayMs`.
 */
export class FileArtShapeStore {
  #file;
  #max;
  #delay;
  #logger;
  #shapes = new Map();
  #timer = null;
  /** Settles when the file has been read (or could not be). */
  ready;

  constructor({ file, max = 5000, saveDelayMs = 5000, logger = console }) {
    if (!file) throw new TypeError('FileArtShapeStore requires file');
    this.#file = file;
    this.#max = max;
    this.#delay = saveDelayMs;
    this.#logger = logger;
    this.ready = this.#load();
  }

  async #load() {
    try {
      const kept = Object.entries(JSON.parse(await readTextFromPathAsync(this.#file)));
      // What was measured while the file was being read is newer.
      this.#shapes = new Map([...kept, ...this.#shapes]);
    } catch { /* none yet, or unreadable: measured again */ }
  }

  get(url) { return this.#shapes.get(keyOf(url)); }

  set(url, shape) {
    const key = keyOf(url);
    this.#shapes.delete(key);
    this.#shapes.set(key, shape);
    while (this.#shapes.size > this.#max) this.#shapes.delete(this.#shapes.keys().next().value);
    if (this.#timer) return;
    this.#timer = setTimeout(() => this.flush(), this.#delay);
    this.#timer.unref?.();
  }

  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    try {
      writeFileAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#shapes)));
    } catch (error) {
      this.#logger.warn?.('content.art.shapes_not_saved', { error: error.message });
    }
  }
}

export default FileArtShapeStore;
