import { readTextFromPathAsync, writeBinaryAtomic } from '#system/utils/FileIO.mjs';
import { join } from 'node:path';

// One installed server owns the directory. Keep only the current snapshot,
// including the pairing grants and revision, across process restarts.
const tails = new Map();
export class RoomRepository {
  constructor(rootDir) {
    this.root = join(rootDir, '.rooms');
  }

  path(id) {
    if (!/^la_[a-f0-9]{40}$/.test(id)) throw Object.assign(Error('Unknown room'), { code: 'not_found' });
    return join(this.root, id + '.json');
  }

  async load(id) {
    try {
      return JSON.parse(await readTextFromPathAsync(this.path(id)));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async update(id, change) {
    return this.serialized(id, async (storage) => {
      const current = await storage.load(id);
      const next = await change(current);
      if (next !== current) await storage.save(next, current?.revision ?? null);
      return next;
    });
  }

  async serialized(id, run) {
    const key = this.path(id);
    const task = (tails.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        let current = await this.load(id);
        return run({
          load: async () => current,
          save: async (next, previousRevision) => {
            if (next.id !== id || (current?.revision ?? null) !== previousRevision) return false;
            writeBinaryAtomic(key, Buffer.from(JSON.stringify(next)), { durable: true, mode: 0o600 });
            current = next;
            return true;
          },
        });
      });
    tails.set(key, task);
    try {
      return await task;
    } finally {
      if (tails.get(key) === task) tails.delete(key);
    }
  }
}
