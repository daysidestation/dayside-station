import { createHash } from 'node:crypto';

/** One bucket in memory, as the release tools write it and as the Worker reads it. */
export function memoryBucket() {
  const objects = new Map();
  const reads = [];
  const tag = bytes => '"' + createHash('md5').update(bytes).digest('hex') + '"';
  return {
    objects, reads,
    store: {
      async get(key) { const bytes = objects.get(key); return bytes ? { bytes: Buffer.from(bytes), tag: tag(bytes) } : null; },
      async put(key, body, replaces) {
        const now = objects.has(key) ? tag(objects.get(key)) : null;
        if (now !== replaces) return false;
        objects.set(key, Buffer.from(body));
        return true;
      },
      async delete(key) { objects.delete(key); },
    },
    binding: {
      async get(key) { reads.push(key); const bytes = objects.get(key); return bytes ? { body: new Blob([bytes]).stream(), json: async () => JSON.parse(bytes) } : null; },
    },
  };
}
