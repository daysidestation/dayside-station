/** Keeps pairing and keys through a restart. Facts about a connection end with the process. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { memoryStore } from '../RelayCore.mjs';

const KEEP = /^(signer|pairing|installation:)/;

export function fileStore(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'relay.json');
  const rows = new Map(existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, 'utf8'))) : []);
  for (const [key, value] of rows) if (key.startsWith('installation:')) rows.set(key, { ...value, connection: null });
  const store = memoryStore(rows);
  const saved = act => async (key, ...rest) => {
    const result = await act(key, ...rest);
    if (KEEP.test(key)) {
      writeFileSync(file + '.new', JSON.stringify(Object.fromEntries([...rows].filter(([name]) => KEEP.test(name)))), { mode: 0o600 });
      renameSync(file + '.new', file);
    }
    return result;
  };
  return { get: store.get, put: saved(store.put), delete: saved(store.delete), update: saved(store.update) };
}
