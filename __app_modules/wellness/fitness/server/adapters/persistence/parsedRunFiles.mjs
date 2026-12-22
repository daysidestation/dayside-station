import { fileSignature, loadYamlSafe } from '#system/utils/FileIO.mjs';

/**
 * A loader for run files that parses each one once per change of the file
 * (mtime, size, inode): the Gem Board lists every Skyline run on each fresh
 * read, ~330 files and ~50 ms of YAML a time (2026-12-01). Readers get copies;
 * a failed read or parse is never kept. Keeps `max` parsed runs at most; a
 * household with more re-parses the oldest it dropped.
 * @returns {(base: string) => object|null} base: the file's path without `.yml`
 */
export function createParsedRunLoader({ max = 4_096 } = {}) {
  const parsed = new Map(); // file -> { signature, record }
  return (base) => {
    const file = `${base}.yml`;
    const signature = fileSignature(file);
    const hit = parsed.get(file);
    if (signature && hit?.signature === signature) return structuredClone(hit.record);
    const record = loadYamlSafe(base);
    parsed.delete(file);
    if (!signature || !record) return record;
    parsed.set(file, { signature, record: structuredClone(record) });
    while (parsed.size > max) parsed.delete(parsed.keys().next().value);
    return record;
  };
}
