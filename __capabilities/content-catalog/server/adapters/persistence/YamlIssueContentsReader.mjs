import path from 'node:path';
import { loadYamlSafe } from '#system/utils/FileIO.mjs';

/** Reads the contents files the feed and its contents agent keep, one per magazine issue. */
export class YamlIssueContentsReader {
  #rootDir;

  /** @param {{ rootDir: string }} config - The folder of `<bookId>.yml` files */
  constructor({ rootDir }) {
    this.#rootDir = rootDir;
  }

  /** @returns {Object|null} The contents file, or null when the issue has none */
  read(bookId) {
    if (!/^[\w-]+$/.test(bookId)) return null;
    return loadYamlSafe(path.join(this.#rootDir, `${bookId}.yml`)) ?? null;
  }
}
