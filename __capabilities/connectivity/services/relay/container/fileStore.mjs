/** Keeps pairing and keys through a restart. Facts about a connection end with the process. */
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { memoryStore } from '../RelayCore.mjs';

const KEEP = /^(signer|pairing|installation:)/;

export function fileStore(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'relay.json');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('Expected a regular relay store');
  const prior = stat ? JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file))) : {};
  if (!prior || typeof prior !== 'object' || Array.isArray(prior)) throw new Error('Invalid relay store');
  const rows = new Map(Object.entries(prior));
  for (const [key, value] of rows) if (key.startsWith('installation:')) rows.set(key, { ...value, connection: null });
  const store = memoryStore(rows);
  // Durable keys share one file. Serialize their changes and keep each
  // candidate private until rename succeeds. Connection traffic stays in memory.
  let tail = Promise.resolve();
  const saved = method => (key, ...rest) => {
    if (!KEEP.test(key)) return store[method](key, ...rest);
    const commit = tail.then(async () => {
      const next = new Map([...rows].filter(([name]) => KEEP.test(name)));
      const result = await memoryStore(next)[method](key, ...rest);
      writeFileSync(file + '.new', JSON.stringify(Object.fromEntries(next)), { mode: 0o600 });
      renameSync(file + '.new', file);
      if (next.has(key)) rows.set(key, next.get(key));
      else rows.delete(key);
      return result;
    });
    tail = commit.catch(() => {});
    return commit;
  };
  return { get: store.get, put: saved('put'), delete: saved('delete'), update: saved('update') };
}
