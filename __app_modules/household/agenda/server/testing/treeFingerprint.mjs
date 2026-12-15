/**
 * Test helper: every file under `dir`, by its path relative to `dir`, with the
 * sha256 of its bytes. Two equal fingerprints mean nothing in the tree was
 * written, added, moved or removed. Uses FileIO, as `audit:fs` asks of testing/.
 */
import path from 'node:path';
import { readDirectory, readTextFromPath } from '#system/utils/FileIO.mjs';
import { sha256Text } from '#system/utils/sha256.mjs';

/** @returns {Map<string, string>} relative path -> sha256 of the file's text ('dir' for a folder, keyed `<path>/`) */
export function treeFingerprint(dir) {
  const result = new Map();
  const visit = (relative) => {
    const entries = readDirectory(path.join(dir, relative), { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) {
        // A folder is listed too, so creating an empty one counts as a write.
        result.set(`${rel}/`, 'dir');
        visit(rel);
      } else {
        result.set(rel, sha256Text(readTextFromPath(path.join(dir, rel))));
      }
    }
  };
  visit('');
  return result;
}
