import { getLinkStatsIfPresent, readYamlFromPath } from '#system/utils/FileIO.mjs';

const isEntry = value => Object.prototype.toString.call(value) === '[object Object]';

export function assertLogEntry(value) {
  if (!isEntry(value)) throw new TypeError('Expected a school log entry mapping');
}

// Only an absent directory entry starts a new log. A dangling link or a
// read failure (even ENOENT after the initial check) leaves the file alone.
// Invalid documents return null so display reads can degrade and writes refuse.
export function readSchoolLog(file, { flat = false } = {}) {
  try {
    if (!getLinkStatsIfPresent(file)) return flat ? [] : { entries: [] };
    const document = readYamlFromPath(file);
    const entries = flat ? document : document?.entries;
    if (Array.isArray(entries) && entries.every(isEntry)) return document;
  } catch { /* Unreadable or malformed YAML. */ }
  return null;
}
