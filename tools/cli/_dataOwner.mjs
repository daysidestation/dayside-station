import { statSync } from 'node:fs';

/**
 * Why this run must stop, or null. A file root creates in the data folder is one the
 * server, which runs as an ordinary user, cannot read or replace.
 */
export function rootRefusal(dataDir, command, { uid = process.getuid?.(), ownerOf = dir => statSync(dir).uid } = {}) {
  if (uid !== 0 || ownerOf(dataDir) === 0) return null;
  return `Run this as the user that owns the data folder. In Docker: docker exec -u node dayside-station node ${command}`;
}
